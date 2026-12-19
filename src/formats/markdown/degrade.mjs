import { createHash } from "node:crypto";
import { parse } from "parse5";
import { documentOfScan, scan } from "../../editor/source/blocks.mjs";
import { degradeBlocks, degradeInline } from "../../shared/degrade.mjs";
import { hasFeature, profileOf } from "../../shared/profiles.mjs";
import { PICTURE_RATIO, shareOfWidth, writtenShare } from "../../shared/markdown-picture.mjs";
import { escapeAttribute, escapeText } from "../../shared/escape.mjs";
import { tableLooks } from "./table-looks.mjs";
import { CALLOUT, CALLOUT_FOLD, CALLOUT_FOLDED, CALLOUT_HEAD, CALLOUT_LABEL, CALLOUT_META, HIGHLIGHT_COLORS, calloutName } from "../../shared/components/markdown.mjs";
import { iconValueOf, oneEmoji } from "../../shared/emoji/icon-value.mjs";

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
//   - a unit Markdown writes otherwise: its markup read as the clipboard's described blocks (`describe`: a callout, a
//     highlight block that is none a page of no vault writes as it is (`panelKept`), a section, a row of columns, a disclosure, small text, a
//     code block with a title, an image with a caption, a side, a width or a crop, a table with merged cells, a header
//     column, widths, its header row off, a cell's own look, list or picture), degraded, and written again as the view
//     writes those blocks (`write`), each id carried over where the degrading kept it, a new one where it made a block;
//   - a unit whose class or attribute Markdown has not: those taken off its start tag (a color, an alignment, an
//     indent; an item's tick in a list that is no to-do list; a code block's folds, wrap, first line's number and height);
//   - a text block's words: degradeInline (an underline, a color, a superscript, a page block…).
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
 * tables, pictures } (`tables`: each table's looks beyond GFM in the page's order, table-looks.mjs tableLooks, null for none: what
 * the writer keeps in the file's note; `pictures`: each picture block of an embed of Obsidian's in the page's order, { src (as
 * written), side ("left", "right", null centred) }, its side the note's too: S8).
 * `before`: the view it was made of, whose blocks' formats a file writes as HTML stay where the block had them (a
 * superscript, a subscript; an underline of the view's look and a yellow highlight wherever they are: stage P2e).
 */
export function degradeView(text, { obsidian = false, before = null } = {}) {
  const PROFILE = profileFor(obsidian);
  const scanned = scan(text);
  const document = documentOfScan(scanned) ?? parse(text, { sourceCodeLocationInfo: true });
  const main = find(document, (node) => node.tagName === "main");
  if (!main) return { text, changed: false, tables: null, pictures: null };
  const taken = new Set([...text.matchAll(/data-block-id="([^"]*)"/g)].map((found) => found[1]));
  const edits = [];
  const replaced = [];
  const tables = [];
  const pictures = [];
  // (The tables a unit written again whole holds: none of their looks beyond GFM.)
  const countTables = (value) => (Array.isArray(value) ? value.reduce((sum, each) => sum + countTables(each), 0)
    : value && typeof value === "object" ? (value.type === "table" ? 1 : 0) + Object.values(value).reduce((sum, each) => sum + countTables(each), 0) : 0);
  const visit = (node, list) => {
    for (const child of elementsOf(node)) {
      if (!isUnit(child)) {
        visit(child, list);
        continue;
      }
      if (rewritten(child, list, { text, obsidian })) {
        const blocks = describe(text, child, list);
        if (blocks) {
          const degraded = degradeBlocks(blocks, PROFILE);
          const fresh = freshIds(attr(child, "data-block-id"), taken);
          const loc = child.sourceCodeLocation;
          edits.push({ start: loc.startOffset, end: loc.endOffset, text: degraded.blocks.map((block) => write(block, fresh)).join("") });
          replaced.push([loc.startOffset, loc.endOffset]);
          for (let count = countTables(degraded.blocks); count > 0; count--) tables.push(null);
          continue;
        }
      }
      if (child.tagName === "div" && classesOf(child).includes("doc-table-wrap")) tables.push(looksOf(child).looks);
      // (An embed in a unit written again whole is written as Markdown's picture, no embed: none of the note's.)
      if (child.tagName === "figure" && classesOf(child).includes("doc-image") && embedImage(child)) {
        const img = find(child, (each) => each.tagName === "img");
        const sides = PROFILE && hasFeature(PROFILE, "imageAlign") ? classesOf(child).filter((name) => SIDES.includes(name)) : [];
        pictures.push({ src: attr(img, "data-ge-src") ?? attr(img, "src") ?? "", side: sides.length === 1 ? sides[0].replace("doc-image--", "") : null });
      }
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
    const degraded = degradeInline(inner, PROFILE, { fileFormats: { underline: true, mark: true, script: scripted.has(unit) } });
    if (degraded !== inner) edits.push({ start: block.innerStart, end: block.innerEnd, text: degraded });
  }
  if (edits.length === 0) return { text, changed: false, tables, pictures };
  edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  return { text: out, changed: out !== text, tables, pictures };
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
  if (tag === "details") return true;
  if (tag === "p") return classes.includes("doc-note");
  if (tag === "blockquote") return false; // a quote holds any block (stage P2e)
  if (tag === "div" && classes.some((name) => SET_APART.has(name) || name === "doc-columns" || name === "doc-column")) return true;
  if (tag === "div" && classes.includes("doc-code")) return elementsOf(node).some((child) => classesOf(child).includes("doc-code-title")); // the view's has none (render.mjs)
  if (tag === "figure" && classes.includes("doc-image")) {
    const caption = elementsOf(node).find((child) => child.tagName === "figcaption");
    const img = find(node, (child) => child.tagName === "img");
    return (caption && textOf(caption).trim() !== "") || Boolean(img && (attr(img, "data-original") !== undefined || attr(img, "data-crop") !== undefined));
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
  if (tag === "p" || /^h[1-6]$/.test(tag) || tag === "li" || tag === "ul" || tag === "ol" || tag === "blockquote") kept = classes.filter((name) => !LOOKS.test(name));
  if (tag === "div" && classes.includes("doc-code")) {
    kept = classes.filter((name) => !INK.test(name) && name !== "doc-code--folded" && name !== "doc-code--nowrap");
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
  // An Obsidian callout (a quote of its type): its title row's label its words, its blocks after that row.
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
  if (apart) return held(text, node, { type: SET_APART.get(apart), ...own });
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
    return blocks ? { type: "details", ...ids(node), html: label ? inner(text, label) : "", blocks } : null;
  }
  if (tag === "div" && classes.includes("doc-code")) {
    const code = find(node, (child) => child.tagName === "code") ?? find(node, (child) => child.tagName === "pre");
    const title = elementsOf(node).find((child) => classesOf(child).includes("doc-code-title"));
    const language = attr(node, "data-language");
    return { type: "code", ...ids(node), text: code ? textOf(code).replace(/\n$/, "") : "", ...(language ? { language } : {}), ...(title && textOf(title).trim() ? { title: textOf(title).trim() } : {}) };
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
    // A highlight block (md-highlight), as the view writes one (render.mjs): div.doc-panel, its background, its emoji first.
    case "highlight": return `<div class="${escapeAttribute(["doc-panel", ...(block.color ? [block.color] : [])].join(" "))}"${id}>${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}\n</div>`;
    case "icon": return oneEmoji(block.icon) ? `<div class="doc-icon"${id}>${escapeText(block.icon)}</div>` : "";
    case "obsidianCallout": {
      // An Obsidian callout, as the view writes one (render.mjs): a quote of its type, its title row first.
      if (typeof block.callout !== "string") return "";
      const fold = block.fold === "-" || block.fold === "+" ? ` ${CALLOUT_FOLD}="${block.fold}"${block.fold === "-" ? ` ${CALLOUT_FOLDED}` : ""}` : "";
      const meta = typeof block.meta === "string" ? ` ${CALLOUT_META}="${escapeAttribute(block.meta)}"` : "";
      const named = calloutName(block.callout);
      return `<blockquote ${CALLOUT}="${escapeAttribute(block.callout)}"${meta}${fold}${id}><div class="${CALLOUT_HEAD}"><span class="${CALLOUT_LABEL}" data-md-default="${escapeAttribute(named)}">${block.html ?? ""}</span></div>${(block.blocks ?? []).map((each) => `\n${write(each, fresh)}`).join("")}\n</blockquote>`;
    }
    case "code": return `<div class="doc-code"${block.language ? ` data-language="${escapeAttribute(block.language)}"` : ""}${id}><pre><code>${escapeText(block.text ?? "")}</code></pre></div>`;
    case "math": return `<div class="doc-math-block"${id}>\\[${escapeText(block.tex ?? "").replaceAll("\\]", "\\&#93;")}\\]</div>`;
    case "divider": return `<hr${id}>`;
    case "image": {
      const sides = (block.classes ?? []).filter((name) => SIDES.includes(name));
      const written = block.span === undefined ? null : writtenShare(block.span);
      return `<figure class="${["doc-image", ...sides].join(" ")}"${written === null ? "" : ` style="--doc-span: ${written}"`}${id}><img src="${escapeAttribute(block.src ?? "")}" alt="${escapeAttribute(block.alt ?? "")}"><figcaption></figcaption></figure>`;
    }
    case "table": {
      const cell = (tag, html, look) => `<${tag}${look ? ` class="${escapeAttribute(look)}"` : ""}>${html}</${tag}>`;
      const [head = [], ...body] = block.rows ?? [];
      const looks = block.looks ?? [];
      return `<div class="doc-table-wrap"${id}><table class="doc-table"><thead><tr>${head.map((html, column) => cell("th", html, looks[0]?.[column])).join("")}</tr></thead><tbody>${body.map((row, r) => `<tr>${row.map((html, column) => cell("td", html, looks[r + 1]?.[column])).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
    default: return "";
  }
}

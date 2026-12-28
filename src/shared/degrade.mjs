import { escapeAttribute, escapeText } from "./escape.mjs";
import { hasFeature, holdsBlock, keptAside, offersBlock } from "./profiles.mjs";
import { tileSlots } from "./table-slots.mjs";
import { validCrop, writtenShare } from "./markdown-picture.mjs";
import { oneEmoji } from "./emoji/icon-value.mjs";
import { HIGHLIGHT_COLORS, HIGHLIGHT_TYPE } from "./components/markdown.mjs";
import { CALLOUT_WORD } from "./components/callout.mjs";
import { fitTitle } from "./code-fence.mjs";

// What a page's profile has not, made into what it has (docs/editor.md
// "Profiles"): one function for blocks, one for words, which the page's paste (src/editor/page/clipboard/)
// and the Markdown writer (src/formats/markdown/degrade.mjs, before put writes the engine's result) both use, so that
// what the page shows of a paste is what the file gets. Pure: no DOM, no parser; the browser and the server read it.
//
// Blocks are the clipboard's described blocks (src/editor/page/clipboard/own/: { type, html, blocks, … }, a block id
// in `id` where the writer reads them of a file's units), degraded so (the Markdown profile's, 2.4 of the plan):
//   - a section, a row of columns and a Sheet area come apart into what they hold (a tab's name a bold paragraph
//     before its blocks);
//   - a quote keeps its blocks (a box of any since stage P2e); a callout (提示块) is itself on a Markdown page (0.5.2's notes
//     6.2: `> [!WARNING]`, one of no type `> [!callout]`), its type kept and its fill's color gone; in an Obsidian vault
//     Obsidian's callout of its type's name (one of none of type `callout`), of what it held; an Obsidian callout pasted into
//     a page of no vault the callout of the nearest type (`callout` one of none; an Obsidian title a bold paragraph first), but
//     one that such a page's own file has (`own`: `> [!info]- 标题`, md-forms, 0.5.5) itself; a quote
//     of GitHub's type (a page of before 0.5.2's) the callout of that type; a highlight block itself (md-highlight:
//     `> [!highlight] 💡`), its icon where it is an emoji and its background color alone, or in an Obsidian vault
//     Obsidian's callout of type highlight (its emoji the title, its color the metadata), else a quote of what it held;
//   - a disclosure is itself where the profile offers one (a Markdown page's since 0.5.2's notes 6.5: `<details><summary>`…), its
//     title plain words where it has no detailsTitleMarks, its color gone where it has no color; elsewhere a bulleted list of
//     one item, its title the item's words, its blocks the item's;
//   - a flowchart is a numbered list, a node an item (its title its words, its other blocks the item's);
//   - small text (小字) is text; a block's colors, alignment and indent go;
//   - an item of a list that is no to-do list loses its tick;
//   - a table's merged cells are made separate (the words in the first), a cell's lists its lines joined with <br>
//     (an item "- " or its number before it), its pictures gone (their words kept); its header row is on (a Markdown
//     table always has one), its header column, widths, numbers, colors and cell looks gone, a column aligned as
//     its header cell is;
//   - an image of a profile of no crop loses it, of no caption its caption a paragraph after it (a Markdown page's has both,
//     its caption plain words: captionMarks); its side (doc-image--left, --right) and width kept, the width
//     the share a width in pixels written into the file is (md-blocks, 2026-12-13: shared/markdown-picture.mjs);
//   - a code block keeps its title, its title row hidden (showTitle) and its author's scrolled lines (wrap) where the profile
//     has a title (codeTitle: a Markdown page's since 0.5.2, its fence's title="…", src/shared/code-fence.mjs), loses its
//     first line's number (a page of no profile's alone) and its folds;
//   - a file, a bookmark and an embed are themselves where the profile offers them (a Markdown page's, 052-md-links), what their
//     link has no words for gone (a caption a paragraph after it, a file's size, a bookmark's icon and cover: cardParts; an
//     embed's sizes); else a paragraph of their link (words alone where their address is no web one);
//   - a page block of a profile that has them but no cardParts (a Markdown page's) its address and words, its icon empty;
//   - any other block (a chart, a database, a custom block, a detail card, an icon…) is left out, counted;
//   - words: degradeInline.
// An id stays with the block that stands for the one it was on (a callout's on its first quote, a disclosure's on its
// list); a block made anew carries none (the writer gives it one).

const TEXT_TYPES = new Set(["paragraph", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6", "note"]);
const LISTS = new Set(["bullets", "numbers", "todo"]);
const SET_APART = new Set(["quote", "callout", "highlight"]);
const WEB = /^(https?:|mailto:)/i;
const INK = /^doc-(text|highlight)-[a-z]+$/;
// The marks a profile without `codeMarks` takes off inside inline code (degradeInline), their words kept there; the
// elements that are inline code (core.mjs markOf makes a <kbd> or a <samp> one).
const CODE_MARKS = new Set(["strong", "b", "em", "i", "s", "del", "strike"]);
const CODES = new Set(["code", "kbd", "samp"]);
const ALIGN = /^doc-align-(left|center|right)$/;

/**
 * Described blocks degraded to what `profile` (src/shared/profiles.mjs) has: { blocks, dropped } (`dropped`: how many
 * blocks were left out, none of them having a way to be written). With no profile, `blocks` as they are. `own`: they are blocks
 * of a page as this one (the writer's; a paste of what this page or another Markdown file of no vault was copied from), what
 * its files may have and it offers nowhere kept (profiles.mjs holdsBlock: a callout with a title).
 */
export function degradeBlocks(blocks, profile, { own = false } = {}) {
  if (!profile) return { blocks, dropped: 0 };
  const state = { profile, own, dropped: 0 };
  const out = flow(blocks, state).filter((block) => keeps(block, state));
  return { blocks: out, dropped: state.dropped };
}

// A page of no profile (a Gallery document) takes a Markdown page's blocks as they are: an Obsidian callout is its quote of
// that type (md-quote-types, 2026-12-14: its block menu's 类型, components/quote/page.mjs), GitHub's alert its callout of
// that type (0.5.2: the same block a Markdown page makes of `> [!WARNING]`).

// A block the profile offers (after degrading, every block should be; one that is not is left out, counted).
function keeps(block, state) {
  // (A GitHub alert is a callout of its type; an Obsidian callout is one of its own, obsidianCallout. One a page of before
  // 2026-12-17 copied as a disclosure marked with its type is a callout too: one() makes it one.)
  const type = block.type === "copy" ? block.kind : block.type;
  if (has(state, type)) return true;
  state.dropped++;
  return false;
}
const has = ({ profile, own }, type) => (own ? holdsBlock : offersBlock)(profile, type);

const flow = (blocks, state) => (blocks ?? []).flatMap((block) => one(block, state));
const idOf = (block) => (block.id ? { id: block.id } : {});
const words = (html, state) => degradeInline(html ?? "", state.profile);
const hasWords = (html) => html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "") !== "";

function one(block, state) {
  if (!block || typeof block !== "object") return [];
  const { profile } = state;
  const type = block.type;
  if (type === "copy") {
    // A copy of a block of a kind the profile offers (an image, a table) stays a copy (made of its unit where that is
    // on the page: a block of this very page, already what it has), what it carries for another page degraded, what
    // the degrading puts beside it (an image's caption) after it; one of another kind is what it carries, degraded.
    if (offersBlock(profile, block.kind)) {
      if (!block.data) return [block];
      const [first, ...rest] = one(block.data, state);
      return first?.type === block.data.type ? [{ ...block, data: first }, ...rest] : [first, ...rest].filter(Boolean);
    }
    if (block.data) return one({ ...block.data, ...idOf(block) }, state);
    state.dropped++;
    return [];
  }
  if (TEXT_TYPES.has(type)) {
    const own = type === "note" && !offersBlock(profile, "note") ? "paragraph" : type;
    return [{ type: own, ...idOf(block), html: words(block.html, state), ...(block.color && keptLooks(block.color, profile) ? { color: keptLooks(block.color, profile) } : {}) }];
  }
  if (LISTS.has(type)) return [list(block, state)];
  if (type === "item") return [item(block, state, block.list ?? "bullets")];
  if (SET_APART.has(type)) return setApart(block, state);
  if (type === "obsidianCallout") return obsidianCallout(block, state);
  // An Obsidian callout a page of before 2026-12-17 copied as a disclosure marked with its type (src/shared/old-callouts.mjs).
  if (type === "details" && typeof block.callout === "string") return obsidianCallout({ ...block, type: "obsidianCallout" }, state);
  if (type === "details") {
    if (offersBlock(profile, "details")) {
      const { color, ...rest } = block;
      const kept = color ? keptLooks(color, profile) : "";
      const title = hasFeature(profile, "detailsTitleMarks") ? words(block.html, state) : plainWords(block.html);
      return [{ ...rest, ...(kept ? { color: kept } : {}), html: title, blocks: flow(block.blocks, state) }];
    }
    const held = flow(block.blocks, state);
    const made = asItem(words(block.html, state), held);
    return made ? [{ type: "bullets", ...idOf(block), blocks: [made] }] : held;
  }
  if (type === "section") return offersBlock(profile, "section") ? [{ ...block, blocks: flow(block.blocks, state) }] : flow(block.blocks, state);
  if (type === "columns") return offersBlock(profile, "columns") ? [block] : (block.columns ?? []).flatMap((column) => flow(column.blocks, state));
  if (type === "column") return flow(block.blocks, state);
  if (type === "sheets") {
    if (offersBlock(profile, "sheets")) return [block];
    return (block.tabs ?? []).flatMap((tab) => [...(tab.name ? [{ type: "paragraph", html: `<strong>${escapeText(tab.name)}</strong>` }] : []), ...flow(tab.blocks, state)]);
  }
  if (type === "flowchart") {
    if (offersBlock(profile, "flowchart")) return [block];
    const items = (block.blocks ?? []).map((step) => (step.type === "item" ? item(step, state, "numbers") : stepItem(step, state))).filter(Boolean);
    return items.length > 0 ? [{ type: "numbers", ...idOf(block), blocks: items }] : [];
  }
  if (type === "step") return stepItem(block, state) ? [{ type: "numbers", blocks: [stepItem(block, state)] }] : [];
  if (type === "code") {
    const kept = { type: "code", ...idOf(block), text: block.text ?? "", ...(block.language ? { language: block.language } : {}) };
    // A profile's title is a fence's title="…": one of both kinds of quote, or of lines, made one it holds (fitTitle), as a copy
    // writes it; else the paste's new block could never be written (put.mjs refuses it).
    if (hasFeature(profile, "codeTitle") && block.title) kept.title = profile ? fitTitle(block.title) : block.title;
    if (hasFeature(profile, "codeTitle") && block.showTitle === false) kept.showTitle = false;
    if (block.wrap === false) kept.wrap = false;
    if (!profile && block.lineStart) kept.lineStart = block.lineStart; // a Markdown fence has no number for its first line
    return [kept];
  }
  if (type === "table") return [table(block, state)];
  if (type === "image") return image(block, state);
  if (type === "file" || type === "bookmark" || type === "embed") return card(block, state);
  if (type === "math" || type === "divider") return [block];
  if (offersBlock(profile, type)) return [block];
  state.dropped++;
  return [];
}

// A block's looks (its colors, a text block's alignment and indent: `color`, space-separated) the profile keeps.
// Inline HTML as its plain words (a disclosure's title on a page of no detailsTitleMarks: its <summary>): its tags gone, a line break
// a space, its character references as they are.
const plainWords = (html) => String(html ?? "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/[\r\n\t]+/g, " ");

function keptLooks(color, profile) {
  const kept = color.split(/\s+/).filter((name) => name && (INK.test(name) ? hasFeature(profile, "blockColor") : ALIGN.test(name) ? hasFeature(profile, "align") : /^doc-indent-/.test(name) ? hasFeature(profile, "indent") : true));
  return kept.join(" ");
}

function list(block, state) {
  const type = offersBlock(state.profile, block.type) ? block.type : "bullets";
  const items = (block.blocks ?? []).flatMap((each) => (each.type === "item" ? [item(each, state, type)] : flow([each], state)));
  return { type, ...idOf(block), ...(type === "numbers" && block.start ? { start: block.start } : {}), blocks: items };
}

// An item in a list of `kind`: its tick where that is a to-do list (its status of Obsidian's, `- [/] x`, in a vault's alone: the
// page builds it there, components/list/index.mjs), what it holds degraded.
function item(block, state, kind) {
  const status = state.profile.dialect === "obsidian" && typeof block.status === "string" ? { status: block.status } : {};
  return { type: "item", ...idOf(block), html: words(block.html, state), ...(block.checked && kind === "todo" ? { checked: true, ...status } : {}), ...(block.list ? { list: block.list } : {}), lists: heldBy(flow(block.lists ?? [], state)) };
}

// What an item holds: blocks other than items (an item alone among them a bulleted list of it).
const heldBy = (blocks) => blocks.map((block) => (block.type === "item" ? { type: "bullets", blocks: [block] } : block));

// An item of words `html` holding `held`; one of no words takes the words of the paragraph it holds first (an item of
// no words holding blocks has no way in Markdown: its marker alone ends it), or is none (null: the blocks go as they are).
function asItem(html, held, id = {}) {
  if (hasWords(html)) return { type: "item", ...id, html, lists: heldBy(held) };
  if (held[0]?.type === "paragraph") return { type: "item", ...id, html: held[0].html, lists: heldBy(held.slice(1)) };
  return null;
}

// A flowchart's node as an item: its title (its first paragraph, past its icon) the item's words, its other blocks the item's.
function stepItem(step, state) {
  const blocks = (step.blocks ?? []).filter((block) => block.type !== "icon");
  const title = blocks[0] && TEXT_TYPES.has(blocks[0].type) ? blocks[0] : null;
  const rest = flow(title ? blocks.slice(1) : blocks, state);
  return asItem(title ? words(title.html, state) : "", rest, idOf(step));
}

// GitHub's alert types and the Obsidian callout types each stands for (Obsidian's own aliases: `important` is a tip,
// `caution` a warning), and the alert each other Obsidian type is nearest to.
const ALERT_TYPES = new Set(["note", "tip", "important", "warning", "caution"]);
const ALERT_OF = {
  abstract: "note", summary: "note", tldr: "note", info: "note", todo: "note", quote: "note", cite: "note", example: "note",
  hint: "tip", success: "tip", check: "tip", done: "tip",
  question: "important", help: "important", faq: "important",
  attention: "warning",
  failure: "caution", fail: "caution", missing: "caution", danger: "caution", error: "caution", bug: "caution",
};

// An Obsidian callout (a quote of its type, obsidianCallout): itself on a page that has them (a Markdown page of no vault its own:
// `own`), words and blocks degraded;
// the callout (提示块) of the nearest type where the page has those (`callout`, the type a vault gives one of none, one of no
// type), its title (when it has one) a bold paragraph first; a quote of its blocks on any other.
function obsidianCallout(block, state) {
  const { profile } = state;
  const held = flow(block.blocks, state);
  if (has(state, "obsidianCallout")) return [{ ...block, html: words(block.html, state), blocks: held }];
  const title = words(block.html, state);
  const blocks = [...(hasWords(title) ? [{ type: "paragraph", html: `<strong>${title}</strong>` }] : []), ...held];
  const type = String(block.callout).toLowerCase();
  if (offersBlock(profile, "callout")) return callout({ type: "callout", ...idOf(block), ...(type === CALLOUT_WORD ? {} : { alert: ALERT_TYPES.has(type) ? type : ALERT_OF[type] ?? "note" }), blocks }, state, blocks);
  return blocks.length ? [{ type: "quote", ...idOf(block), blocks }] : [];
}

// A callout (提示块), its type (`alert`, one of GitHub's five) or none: itself where the page has them (a Markdown page), its
// blocks degraded and its fill's color gone (a Markdown file writes none: `[!callout]`), one of a type holding nothing one
// of none (GitHub reads no alert of no words: `> [!NOTE]` alone a quote); Obsidian's callout of its type's name (one of none
// of type `callout`, as Obsidian names it) where the page has those; else null (setApart: a quote of what it holds).
function callout(block, state, held = flow(block.blocks, state).filter((each) => each.type !== "icon")) {
  const { profile } = state;
  const alert = ALERT_TYPES.has(String(block.alert).toLowerCase()) ? String(block.alert).toLowerCase() : null;
  const color = block.color && hasFeature(profile, "blockColor") ? keptLooks(block.color, profile) : "";
  if (offersBlock(profile, "callout")) return [{ type: "callout", ...idOf(block), ...(alert && held.length ? { alert } : {}), ...(color ? { color } : {}), blocks: held }];
  if (offersBlock(profile, "obsidianCallout")) return [{ type: "obsidianCallout", ...idOf(block), callout: alert ?? CALLOUT_WORD, html: "", blocks: held }];
  return null;
}

// A quote, a callout or a highlight block (stage P2e): a quote holds any block; a callout is one where the page has those
// (callout(): GitHub's type kept, or Obsidian's callout of it in a vault), a quote of GitHub's type (`alert`: a page of before
// 0.5.2's) the callout of that type; a highlight block, and a callout on a page of neither, a quote of what it holds. A
// highlight block's icon goes.
function setApart(block, state) {
  const { profile } = state;
  if (block.type === "highlight" && (offersBlock(profile, "highlight") || offersBlock(profile, "obsidianCallout"))) return highlight(block, state);
  if (block.type === "callout" || (block.type === "quote" && block.alert)) {
    const made = callout({ ...block, type: "callout" }, state);
    if (made) return made;
  }
  if (offersBlock(profile, block.type) && block.type !== "quote") return [{ ...block, blocks: flow(block.blocks, state) }];
  const held = flow(block.blocks, state).filter((each) => each.type !== "icon");
  if (offersBlock(profile, "quote")) return held.length ? [{ type: "quote", ...idOf(block), blocks: held }] : [];
  const out = [];
  let run = null;
  for (const each of held) {
    if (each.type === "paragraph") {
      if (!run) {
        run = { type: "quote", ...(out.length === 0 ? idOf(block) : {}), blocks: [] };
        out.push(run);
      }
      run.blocks.push(each);
    } else {
      run = null;
      out.push(each);
    }
  }
  return out;
}

// A highlight block (md-highlight) where the page has those, or Obsidian's callouts: its icon kept where it is an emoji (a
// Markdown file writes no other: one of the 图标 tab, a picture, goes), its blocks degraded, its looks its background color
// alone where the page has no colors but a highlight block's (`highlightColor`: a text color's look, an alignment go); in an
// Obsidian vault Obsidian's callout of type highlight, its emoji its title and its background color its metadata, the bytes
// a page of no vault writes (`> [!highlight|yellow] 💡`).
function highlight(block, state) {
  const { profile } = state;
  const icon = (block.blocks ?? []).find((each) => each?.type === "icon")?.icon;
  const emoji = oneEmoji(icon) ? icon : null;
  const held = flow((block.blocks ?? []).filter((each) => each?.type !== "icon"), state);
  const names = String(block.color ?? "").split(/\s+/).filter(Boolean);
  const background = names.map((name) => /^doc-highlight-([a-z]+)$/.exec(name)?.[1]).find((name) => HIGHLIGHT_COLORS.includes(name)) ?? null;
  if (!offersBlock(profile, "highlight")) return [{ type: "obsidianCallout", ...idOf(block), callout: HIGHLIGHT_TYPE, html: emoji ? escapeText(emoji) : "", ...(background ? { meta: background } : {}), blocks: held }];
  const looks = hasFeature(profile, "blockColor") ? keptLooks(names.join(" "), profile) : hasFeature(profile, "highlightColor") && background ? `doc-highlight-${background}` : "";
  return [{ type: "highlight", ...idOf(block), ...(looks ? { color: looks } : {}), blocks: [...(emoji ? [{ type: "icon", icon: emoji }] : []), ...held] }];
}

// A table as a Markdown page has one: a list or a picture in a cell its words where the profile has neither in a cell
// (tableCellLists, tableCellPictures); no header column, widths, numbers or chart key (a Markdown page keeps those aside: a
// table pasted there starts without them); a column aligned as its first row's cell over it is (CELL_ALIGN_CLASSES), the
// header row's look the view's (bold on gray). Its merged cells kept where the profile has them (tableMerge: a Markdown page
// since 0.5.2, written as GFM's slots, the note saying the merge), else made separate (the words in the first slot); its
// header row as it was where the profile switches it (tableHeaderRow), on for a table from another program (`outside`: a
// Gallery document's 一键优化 gives it one), always on where the profile does not. A merged cell of the first row reaching
// into the body where its header row is on keeps its first row's part alone (a span never crosses the header row and the
// body), the slots below it separate empty cells. A profile of every table feature and none kept aside takes the table as
// it is.
const MAX_SPAN = 1000; // a merged cell's rows or columns at most (editor/source/table.mjs's)
const TABLE_FEATURES = ["tableMerge", "tableHeaderRow", "tableHeaderColumn", "tableWidths", "tableCellLists", "tableCellPictures", "tableCellLooks", "tableColor"];
function table(block, state) {
  const { profile } = state;
  if (TABLE_FEATURES.every((feature) => hasFeature(profile, feature) && !keptAside(profile, feature))) return block;
  const rows = block.rows ?? [];
  const header = !hasFeature(profile, "tableHeaderRow") || Boolean(block.outside) || block.header === true;
  const merges = hasFeature(profile, "tableMerge");
  const spanOf = (r, index) => block.spans?.[r]?.[index] ?? [1, 1];
  const lookOf = (r, index) => block.looks?.[r]?.[index] ?? "";
  // Its cells by their slots (each "row:index" where it begins and over every slot it covers).
  const placed = tileSlots(rows.map((row, r) => ({ section: 0, cells: row.map((_, index) => ({ ref: `${r}:${index}`, rowspan: spanOf(r, index)[0], colspan: spanOf(r, index)[1] })) })));
  const grid = [];
  const looks = [];
  const spans = [];
  const aligns = [];
  const alignOf = (look) => String(look ?? "").split(/\s+/).find((name) => ALIGN.test(name)) ?? null;
  if (placed) {
    // Each merged cell kept as far as it may be (all of it, or where the header row is on its first row's part alone: never
    // across the header row and the body), the slots it covered past that separate empty cells; none kept without tableMerge.
    const kept = (place) => (!merges ? [1, 1] : header && place.r === 0 && place.rows > 1 ? [1, place.cols] : [place.rows, place.cols]);
    placed.matrix.forEach((slots, r) => {
      grid[r] = [];
      looks[r] = [];
      spans[r] = [];
      slots.forEach((ref, c) => {
        const place = placed.places.get(ref);
        const [down, across] = kept(place);
        if (place.r === r && place.c === c) {
          const [from, index] = ref.split(":").map(Number);
          grid[r].push(rows[from][index] ?? "");
          looks[r].push(lookOf(from, index));
          spans[r].push([down, across]);
        } else if (r < place.r + down && c < place.c + across) return;
        else {
          grid[r].push("");
          looks[r].push("");
          spans[r].push([1, 1]);
        }
      });
    });
    // Each column's alignment: its first row's cell's over it (a merged one's over each column it covers).
    placed.matrix[0].forEach((ref) => aligns.push(alignOf(lookOf(...ref.split(":").map(Number)))));
  } else {
    // Spans that tile no table (cut short, said wrong): spread as they say, a slot two claim the first's, each cell its own.
    rows.forEach((row, r) => {
      let column = 0;
      grid[r] ??= [];
      looks[r] ??= [];
      row.forEach((cell, index) => {
        while (grid[r][column] !== undefined) column++;
        // (Within the table's rows, at most MAX_SPAN columns: a span said wrong makes no rows or columns of its own.)
        const down = Math.min(spanOf(r, index)[0], rows.length - r);
        const across = Math.min(spanOf(r, index)[1], MAX_SPAN);
        for (let dr = 0; dr < down; dr++) {
          for (let dc = 0; dc < across; dc++) {
            grid[r + dr] ??= [];
            looks[r + dr] ??= [];
            if (grid[r + dr][column + dc] !== undefined) continue;
            grid[r + dr][column + dc] = dr === 0 && dc === 0 ? cell : "";
            looks[r + dr][column + dc] = dr === 0 && dc === 0 ? lookOf(r, index) : "";
          }
        }
        column += across;
      });
    });
    const columns = Math.max(1, ...grid.map((row) => row.length));
    grid.forEach((row, r) => {
      spans[r] = [];
      for (let column = 0; column < columns; column++) {
        row[column] ??= "";
        looks[r][column] ??= "";
        spans[r].push([1, 1]);
      }
    });
    for (let column = 0; column < columns; column++) aligns.push(alignOf(looks[0]?.[column]));
  }
  // Each cell's look: the header row's (bold on gray) where it is on, its column's alignment (a cell's first column's).
  const headerLook = ["doc-bold", "doc-highlight-gray"];
  const merged = spans.some((row) => row.some(([down, across]) => down > 1 || across > 1));
  const final = tileSlots(spans.map((row, r) => ({ section: 0, cells: row.map(([rowspan, colspan], index) => ({ ref: `${r}:${index}`, rowspan, colspan })) })));
  const columnOf = (r, at) => final?.places.get(`${r}:${at}`)?.c ?? at;
  const cells = grid.map((row) => row.map((html) => cellWords(html ?? "", state)));
  return {
    type: "table", ...idOf(block),
    rows: cells,
    ...(header ? { header: true } : {}),
    looks: cells.map((row, r) => row.map((_, at) => [...(r === 0 && header ? headerLook : []), ...(aligns[columnOf(r, at)] ? [aligns[columnOf(r, at)]] : [])].join(" "))),
    ...(merged ? { spans } : {}),
  };
}

/** A table cell's inline HTML degraded to what `profile` has (its lists its lines, its pictures their words: table()). */
export const degradeCell = (html, profile) => (profile ? cellWords(html, { profile, dropped: 0 }) : html);

// A cell's words: its lists its lines (each item "- ", or its number, before its words), its pictures gone but for
// their words (alt), each line a <br> apart.
function cellWords(html, state) {
  let text = String(html);
  if (!hasFeature(state.profile, "tableCellLists") || !cellLists(text)) text = listsAsLines(text);
  if (!hasFeature(state.profile, "tableCellPictures")) text = text.replace(/<img\b[^>]*>/gi, pictureWords);
  else text = picturesOutOfLinks(text);
  return degradeInline(text, state.profile).replace(/^(?:<br\s*\/?>)+|(?:<br\s*\/?>)+$/g, "");
}

// A picture's words (its alt).
const pictureWords = (tag) => escapeText(decoded(/\balt="([^"]*)"/i.exec(tag)?.[1] ?? ""));

// A cell's pictures in a link their words, the link kept (052-md-table-cells' review: a Markdown page reads none in a link as a
// cell's picture, src/formats/markdown/render.mjs cellPictureOf, so that a pasted table of badges, <a><img></a>, was held on a
// card at each save; as a profile of no pictures in a cell has them, as before). What an atom holds stays as it is (a badge of a
// Markdown page's own, written back from its source).
function picturesOutOfLinks(html) {
  if (!/<a\b/i.test(html) || !/<img\b/i.test(html)) return html;
  let out = "";
  let links = 0;
  let atom = null; // the name of the atom's element and how many of that name are open in it
  for (const token of tokens(html)) {
    if (atom) {
      if (token.name === atom.name && token.kind === "open" && !token.void) atom.depth++;
      else if (token.name === atom.name && token.kind === "close" && --atom.depth === 0) atom = null;
    } else if (token.kind === "open" && !token.void && atomic(token)) atom = { name: token.name, depth: 1 };
    else if (token.name === "a" && token.kind === "open" && !token.void) links++;
    else if (token.name === "a" && token.kind === "close") links = Math.max(0, links - 1);
    out += !atom && links > 0 && token.name === "img" && token.kind === "open" ? pictureWords(token.raw) : token.raw;
  }
  return out;
}

// Whether every list of a cell's is one the cell holds as such (source/blocks.mjs listProblem, the page's own cell lists): a
// <ul> or an <ol> of <li>s, no attribute on any of them (no start, no to-do's tick), none in another. Any other's cell has its
// lists' lines (a numbered one's numbers kept, a to-do list's words), as a profile of no lists in a cell has (052-md-table-cells:
// a Markdown page writes a cell's list as GitHub and Obsidian draw one, <ul><li>…</li></ul>, the to-dos as before).
function cellLists(html) {
  if (!/<(ul|ol)\b/i.test(html)) return true;
  let depth = 0;
  for (const token of tokens(html)) {
    if (token.kind === "comment" || token.kind === "text") continue;
    const list = token.name === "ul" || token.name === "ol";
    if (token.kind === "open" && list) {
      if (depth > 0 || token.attrs.trim()) return false;
      depth++;
    } else if (token.kind === "close" && list) depth = Math.max(0, depth - 1);
    else if (token.name === "li" && (depth === 0 || (token.kind === "open" && token.attrs.trim()))) return false;
  }
  return true;
}

// A cell's lists (<ul>, <ol> of <li>, as a cell holds them) as its lines.
function listsAsLines(html) {
  if (!/<(ul|ol)\b/i.test(html)) return html;
  let out = "";
  const stack = [];
  let broken = false; // what comes next starts a line of its own (a list, an item, what follows a list)
  const lineBreak = () => {
    if (out !== "" && !/<br\s*\/?>$/i.test(out)) out += "<br>";
    broken = false;
  };
  for (const token of tokens(html)) {
    if (token.kind === "open" && (token.name === "ul" || token.name === "ol")) {
      stack.push({ kind: token.name, count: Number(/\bstart="(\d+)"/i.exec(token.raw)?.[1] ?? 1) - 1 });
      broken = true;
      continue;
    }
    if (token.kind === "close" && (token.name === "ul" || token.name === "ol")) {
      stack.pop();
      broken = true;
      continue;
    }
    if (token.kind === "open" && token.name === "li" && stack.length) {
      const top = stack.at(-1);
      top.count++;
      lineBreak();
      out += top.kind === "ol" ? `${top.count}. ` : "- ";
      continue;
    }
    if (token.kind === "close" && token.name === "li") {
      broken = true;
      continue;
    }
    if (token.kind === "text" && !token.raw.trim() && broken) continue; // the white space between a list's tags
    if (broken) lineBreak();
    out += token.raw;
  }
  return out;
}

// An image as Markdown writes one: its picture and words, its side and width (the HTML GitHub and Obsidian both read:
// src/formats/markdown/pictures.mjs), its caption and crop (052-md-image: a figure, the file's note); its caption a paragraph
// after it where the profile has none.
const SIDES = ["doc-image--left", "doc-image--right"];
function image(block, state) {
  const { profile } = state;
  const kept = { type: "image", ...idOf(block), src: block.src ?? "", ...(block.alt ? { alt: block.alt } : {}) };
  if (hasFeature(profile, "imageAlign") && block.classes) {
    const classes = profile ? block.classes.filter((name) => SIDES.includes(name)) : block.classes;
    if (classes.length) kept.classes = classes;
  }
  if (hasFeature(profile, "imageWidth") && block.span !== undefined) {
    const span = profile ? writtenShare(block.span) : block.span;
    if (span !== null) kept.span = profile ? Number(span) : span;
  }
  // (A crop of a profile's page is one the page writes: its box checked where the profile is one, a Markdown page's note says it.)
  if (hasFeature(profile, "imageCrop") && block.original && (!profile || validCrop(block.crop))) Object.assign(kept, { original: block.original, crop: block.crop });
  // (A caption of plain words where the profile has no marks in one, a Markdown page's: its figure's <figcaption>, 052-md-image.)
  const plain = (html) => html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, "").replace(/[\r\n\t]+/g, " ");
  const told = block.caption && !hasFeature(profile, "captionMarks") ? plain(block.caption) : block.caption;
  if (hasFeature(profile, "imageCaption")) return [{ ...kept, ...(told && (told === block.caption || hasWords(told)) ? { caption: told } : {}) }];
  const caption = words(block.caption ?? "", state);
  return [kept, ...(hasWords(caption) ? [{ type: "paragraph", html: caption }] : [])];
}

// A file, a bookmark or an embed: a paragraph of its link, or of its words where its address is no web one; none for
// one that says nothing.
// A file, a bookmark, an embed: itself where the profile offers it (a Markdown page's, 052-md-links: its link and a comment
// after it), what its link has no words for (`cardParts`) gone (a file's size, a bookmark's icon and cover), its caption a
// paragraph after it, an embed's sizes gone where the profile has none; else a paragraph of its link.
function card(block, state) {
  const { profile } = state;
  const { type } = block;
  if (!offersBlock(profile, type)) {
    if (type === "file") return linkLine(block, block.href, block.name, state);
    if (type === "bookmark") return linkLine(block, block.href, block.title || block.href, state);
    return linkLine(block, block.src, block.src, state);
  }
  if (hasFeature(profile, "cardParts")) return [block];
  const kept = { ...block };
  for (const part of ["caption", "size", "icon", "cover", ...(type === "embed" && !hasFeature(profile, "sizes") ? ["height", "span"] : [])]) delete kept[part];
  const told = degradeInline(block.caption ?? "", profile);
  return [{ ...kept, caption: "" }, ...(hasWords(told) ? [{ type: "paragraph", html: told }] : [])];
}

function linkLine(block, href, label, state) {
  const shown = String(label ?? "").trim();
  if (!shown && !href) {
    state.dropped++;
    return [];
  }
  const html = href && WEB.test(href) ? `<a href="${escapeAttribute(href)}">${escapeText(shown || href)}</a>` : escapeText(shown);
  return [{ type: "paragraph", ...idOf(block), html }];
}

// ---------- words ----------

// The pieces of inline HTML: text, a comment, a start tag (its name, its attributes as written), an end tag.
const TOKEN = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const VOID = new Set(["br", "img", "wbr", "hr", "input"]);

function* tokens(html) {
  let at = 0;
  for (const found of html.matchAll(TOKEN)) {
    if (found.index > at) yield { kind: "text", raw: html.slice(at, found.index) };
    const raw = found[0];
    if (raw.startsWith("<!--")) yield { kind: "comment", raw };
    else yield { kind: found[1] ? "close" : "open", name: found[2].toLowerCase(), attrs: found[3] ?? "", raw, void: Boolean(found[4]) || VOID.has(found[2].toLowerCase()) };
    at = found.index + raw.length;
  }
  if (at < html.length) yield { kind: "text", raw: html.slice(at) };
}

// Whether a tag's token opens what degradeInline keeps as it is: a read-only atom of a Markdown view, a formula, a chip.
const atomic = (token) => /(?:^|\s)class\s*=\s*["']?[^"'>]*\b(?:doc-md-atom|doc-math-inline)\b/.test(token.attrs) || /(?:^|\s)data-ge-atom\b/.test(token.attrs);

/**
 * Tokens with each link inside inline code put around the code (where the profile has no marks inside code: a Markdown
 * code span holds words alone, a link around it `[\`code\`](url)`): a Gallery document's link over words and half a code
 * goes into the code (src/editor/page/marks.mjs keepingCode), pasted here the whole code takes it, as a mark over part of a
 * code takes the whole code on such a page; the code's first link around it, the links in it gone, their words kept (in
 * a link already, the links in it gone alone). What an atom holds stays as it is.
 */
function linksOutOfCode(list) {
  const out = [];
  let links = 0; // the links open around the token
  const endOf = (from) => {
    const { name } = list[from];
    for (let at = from + 1, depth = 0; at < list.length; at++) {
      if (list[at].name !== name || list[at].void) continue;
      if (list[at].kind === "open") depth++;
      else if (list[at].kind === "close" && depth-- === 0) return at;
    }
    return -1;
  };
  for (let at = 0; at < list.length; at++) {
    const token = list[at];
    const end = token.kind === "open" && !token.void && (atomic(token) || CODES.has(token.name)) ? endOf(at) : -1;
    const inner = end < 0 ? [] : list.slice(at + 1, end);
    const isLink = (each) => each.name === "a" && (each.kind === "open" || each.kind === "close");
    if (end < 0 || atomic(token) || !inner.some(isLink)) {
      if (end >= 0) {
        out.push(...list.slice(at, end + 1));
        at = end;
      } else {
        if (token.name === "a" && token.kind === "open" && !token.void) links++;
        if (token.name === "a" && token.kind === "close") links = Math.max(0, links - 1);
        out.push(token);
      }
      continue;
    }
    const link = links === 0 ? inner.find((each) => each.name === "a" && each.kind === "open") : null;
    out.push(...(link ? [link] : []), token, ...inner.filter((each) => !isLink(each)), list[end], ...(link ? [{ kind: "close", name: "a", raw: "</a>" }] : []));
    at = end;
  }
  return out;
}

const attrOf = (attrs, name) => {
  const found = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, "i").exec(attrs);
  return found ? found[1] ?? found[2] ?? found[3] ?? "" : null;
};
const decoded = (value) => value.replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const VAULT_HIGHLIGHT = /^doc-highlight-(red|orange|yellow|green|blue|purple)$/;

/** An underline as a Markdown view shows a file's <u> or <ins> (src/formats/markdown/render.mjs): a plain thin line. */
export const FILE_UNDERLINE = "doc-underline-plain doc-underline-thin";

/**
 * Inline HTML (a text block's words, as the page writes them) degraded to what `profile` has: an underline, a
 * superscript or subscript, a <mark> and a color (the kit's ink classes) taken off, their words kept (an underline of a profile
 * of no underline looks, a Markdown page's since 052-md-marks, the page's own: <u class=FILE_UNDERLINE>, an <ins> one too); a link shown with
 * its icon (a page block, a link mention) a plain link of its words, or its words alone where its address is no web
 * one (one left empty gone); a detail card's entry its words; where the profile has no marks inside inline code
 * (`codeMarks`: a Markdown code span holds words alone), a bold, an italic or a strikethrough inside a <code> taken
 * off, its words kept in the code, and a link in it put around it (linksOutOfCode). Anything else as it was, the same characters; what an
 * atom holds (a read-only atom of a Markdown view, a formula, a chip of the page's) as it is, whatever it is.
 * `fileFormats` (the Markdown writer's: src/formats/markdown/degrade.mjs, stage P2e): the formats a Markdown file writes
 * as HTML that its view shows kept, as the file's own (the page makes none of them): { underline (an underline of the
 * view's look: its classes FILE_UNDERLINE alone), script (a superscript and a subscript: the block had one), mark (a
 * yellow highlight, a <mark>'s) }. A profile of highlights and no colors (an Obsidian vault's Markdown: `highlight`) keeps a
 * highlight of Obsidian's six colours (its ==…==, ==🔴…==), the rest of the colors taken off.
 */
export function degradeInline(html, profile, { fileFormats = null } = {}) {
  if (!profile || !html || !html.includes("<")) return html;
  const color = hasFeature(profile, "color");
  const highlights = !color && hasFeature(profile, "highlight"); // (an Obsidian vault's Markdown: its colours' highlights, profile.mjs)
  const underline = hasFeature(profile, "underline");
  const plainLine = underline && !hasFeature(profile, "underlineLooks");
  const script = hasFeature(profile, "script") || Boolean(fileFormats?.script);
  const mentions = hasFeature(profile, "mentions");
  const cardParts = hasFeature(profile, "cardParts");
  const cards = offersBlock(profile, "dialog");
  const codeMarks = hasFeature(profile, "codeMarks");
  let out = "";
  const stack = []; // { name, end: what its end tag becomes, skip: what it holds goes, atom: what it holds stays }
  const skipping = () => stack.some((entry) => entry.skip);
  const inAtom = () => stack.some((entry) => entry.atom);
  for (const token of codeMarks ? tokens(html) : linksOutOfCode([...tokens(html)])) {
    if (token.kind !== "open" && token.kind !== "close") {
      if (!skipping()) out += token.raw;
      continue;
    }
    if (inAtom()) {
      if (token.kind === "open" && !token.void) stack.push({ name: token.name, end: `</${token.name}>`, skip: false, atom: false });
      if (token.kind === "close") {
        const at = stack.findLastIndex((entry) => entry.name === token.name);
        if (at >= 0) stack.splice(at, stack.length - at);
      }
      if (!skipping()) out += token.raw;
      continue;
    }
    if (token.kind === "close") {
      const at = stack.findLastIndex((entry) => entry.name === token.name);
      if (at < 0) {
        if (!skipping()) out += token.raw;
        continue;
      }
      const [entry] = stack.splice(at, stack.length - at);
      if (!skipping() && !entry.skip) out += entry.end;
      continue;
    }
    const { name, attrs } = token;
    const classes = (attrOf(attrs, "class") ?? "").split(/\s+/).filter(Boolean);
    const inMention = stack.some((entry) => entry.mention);
    const inCode = stack.some((entry) => CODES.has(entry.name) && !entry.skip);
    let open = token.raw;
    let end = token.void ? "" : `</${name}>`;
    let skip = false;
    let mention = false;
    const atom = classes.includes("doc-md-atom") || classes.includes("doc-math-inline") || /(?:^|\s)data-ge-atom\b/.test(attrs);
    if (atom) open = token.raw;
    else if (inCode && !codeMarks && CODE_MARKS.has(name)) open = end = "";
    else if ((name === "u" || name === "ins") && !underline && !(fileFormats?.underline && name === "u" && classes.join(" ") === FILE_UNDERLINE)) open = end = "";
    else if ((name === "u" || name === "ins") && plainLine) {
      open = `<u class="${FILE_UNDERLINE}">`;
      end = "</u>";
    }
    else if ((name === "sup" || name === "sub") && !script) open = end = "";
    else if (name === "mark" && !color && !fileFormats?.mark) open = end = "";
    else if (name === "a" && classes.includes("doc-link-mention") && !mentions) {
      const href = attrOf(attrs, "href");
      mention = true;
      if (href === null) skip = true; // one left empty: nothing to read
      else if (WEB.test(decoded(href))) open = `<a href="${escapeAttribute(decoded(href))}">`;
      else open = end = "";
    } else if (name === "a" && classes.includes("doc-link-mention") && !cardParts) {
      // A page block of a profile that keeps it as a link and its comment (a Markdown page's, 052-md-links: `[页面](其他.md)<!--
      // gallery:mention -->`): its address and its words, its icon an empty one (the file keeps no picture of it), no target.
      const href = attrOf(attrs, "href");
      mention = true;
      if (href === null) skip = true;
      else open = `<a class="doc-link-mention" href="${escapeAttribute(decoded(href))}"><span class="doc-link-mention-icon"></span>`;
    } else if (name === "a" && classes.includes("doc-dialog-trigger") && !cards) open = end = "";
    else if (inMention && (name === "img" || classes.includes("doc-link-mention-icon"))) {
      skip = !token.void; // its icon: the link's words alone (where the page block is kept, the empty one its start wrote)
      open = end = "";
    }
    else if (name === "span" && !color && classes.some((each) => INK.test(each)) && !(fileFormats?.mark && classes.length === 1 && classes[0] === "doc-highlight-yellow") && !(highlights && classes.length === 1 && VAULT_HIGHLIGHT.test(classes[0]))) {
      const kept = classes.filter((each) => !INK.test(each));
      const rest = attrs.replace(/(?:^|\s)class\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+)/i, "").trim();
      if (kept.length === 0 && !rest) open = end = "";
      else open = `<span${kept.length ? ` class="${kept.join(" ")}"` : ""}${rest ? ` ${rest}` : ""}>`;
    }
    if (!skip && !skipping()) out += open;
    if (!token.void) stack.push({ name, end, skip, mention, atom });
  }
  return out;
}

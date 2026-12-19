import { escapeAttribute, escapeText } from "./escape.mjs";
import { hasFeature, offersBlock } from "./profiles.mjs";
import { writtenShare } from "./markdown-picture.mjs";
import { oneEmoji } from "./emoji/icon-value.mjs";
import { HIGHLIGHT_COLORS, HIGHLIGHT_TYPE } from "./components/markdown.mjs";

// What a page's profile has not, made into what it has (docs/editor.md
// "Profiles"): one function for blocks, one for words, which the page's paste (src/editor/page/clipboard/)
// and the Markdown writer (src/formats/markdown/degrade.mjs, before put writes the engine's result) both use, so that
// what the page shows of a paste is what the file gets. Pure: no DOM, no parser; the browser and the server read it.
//
// Blocks are the clipboard's described blocks (src/editor/page/clipboard/own/: { type, html, blocks, … }, a block id
// in `id` where the writer reads them of a file's units), degraded so (the Markdown profile's, 2.4 of the plan):
//   - a section, a row of columns and a Sheet area come apart into what they hold (a tab's name a bold paragraph
//     before its blocks);
//   - a quote keeps its blocks (a box of any since stage P2e); a callout is the page's 提示块, GitHub's alert (a note)
//     or in an Obsidian vault Obsidian's callout (a note), of what it held; an alert or a callout of the other platform
//     the nearest type of this one's (an Obsidian title a bold paragraph first); a highlight block itself (md-highlight:
//     `> [!highlight] 💡`), its icon where it is an emoji and its background color alone, or in an Obsidian vault
//     Obsidian's callout of type highlight (its emoji the title, its color the metadata), else a quote of what it held;
//   - a disclosure is a bulleted list of one item, its title the item's words, its blocks the item's;
//   - a flowchart is a numbered list, a node an item (its title its words, its other blocks the item's);
//   - small text (小字) is text; a block's colors, alignment and indent go;
//   - an item of a list that is no to-do list loses its tick;
//   - a table's merged cells are made separate (the words in the first), a cell's lists its lines joined with <br>
//     (an item "- " or its number before it), its pictures gone (their words kept); its header row is on (a Markdown
//     table always has one), its header column, widths, numbers, colors and cell looks gone, a column aligned as
//     its header cell is;
//   - an image loses its crop, its caption a paragraph after it; its side (doc-image--left, --right) and width kept, the width
//     the share a width in pixels written into the file is (md-blocks, 2026-12-13: shared/markdown-picture.mjs);
//   - a code block loses its title, its first line's number and its folds;
//   - a file, a bookmark and an embed are a paragraph of their link (words alone where their address is no web one);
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
 * blocks were left out, none of them having a way to be written). With no profile, `blocks` as they are.
 */
export function degradeBlocks(blocks, profile) {
  if (!profile) return { blocks, dropped: 0 };
  const state = { profile, dropped: 0 };
  const out = flow(blocks, state).filter((block) => keeps(block, state));
  return { blocks: out, dropped: state.dropped };
}

// A page of no profile (a Gallery document) takes a Markdown page's blocks as they are (md-quote-types, 2026-12-14): a
// GitHub alert and an Obsidian callout are its quotes of that type (their block menu's 类型, components/quote/page.mjs), no
// longer Gallery's callout, so that the same source never makes two kinds of block (Gallery's 提示块 stays its own block).

// A block the profile offers (after degrading, every block should be; one that is not is left out, counted).
function keeps(block, state) {
  // (A GitHub alert is a quote marked with its type, its own type; an Obsidian callout is one of its own, obsidianCallout.)
  // (One a page of before 2026-12-17 copied as a disclosure marked with its type is a callout too: one() makes it one.)
  const type = block.type === "copy" ? block.kind : block.type === "quote" && block.alert ? "githubAlert" : block.type;
  if (offersBlock(state.profile, type)) return true;
  state.dropped++;
  return false;
}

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
    if (offersBlock(profile, "details")) return [{ ...block, html: words(block.html, state), blocks: flow(block.blocks, state) }];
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
    if (hasFeature(profile, "codeTitle") && block.title) kept.title = block.title;
    if (hasFeature(profile, "codeFold") && block.lineStart) kept.lineStart = block.lineStart;
    return [kept];
  }
  if (type === "table") return [table(block, state)];
  if (type === "image") return image(block, state);
  if (type === "file") return linkLine(block, block.href, block.name, state);
  if (type === "bookmark") return linkLine(block, block.href, block.title || block.href, state);
  if (type === "embed") return linkLine(block, block.src, block.src, state);
  if (type === "math" || type === "divider") return [block];
  if (offersBlock(profile, type)) return [block];
  state.dropped++;
  return [];
}

// A block's looks (its colors, a text block's alignment and indent: `color`, space-separated) the profile keeps.
function keptLooks(color, profile) {
  const kept = color.split(/\s+/).filter((name) => name && (INK.test(name) ? hasFeature(profile, "color") : ALIGN.test(name) ? hasFeature(profile, "align") : /^doc-indent-/.test(name) ? hasFeature(profile, "indent") : true));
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

// An Obsidian callout (a quote of its type, obsidianCallout): itself on a page that has them, words and blocks degraded;
// GitHub's alert of the nearest type where the page has those, its title (when it has one) a bold paragraph first;
// a quote of its blocks on any other.
function obsidianCallout(block, state) {
  const { profile } = state;
  const held = flow(block.blocks, state);
  if (offersBlock(profile, "obsidianCallout")) return [{ ...block, html: words(block.html, state), blocks: held }];
  const title = words(block.html, state);
  const blocks = [...(hasWords(title) ? [{ type: "paragraph", html: `<strong>${title}</strong>` }] : []), ...held];
  const type = String(block.callout).toLowerCase();
  if (offersBlock(profile, "githubAlert") && blocks.length) return [{ type: "quote", ...idOf(block), alert: ALERT_TYPES.has(type) ? type : ALERT_OF[type] ?? "note", blocks }];
  return blocks.length ? [{ type: "quote", ...idOf(block), blocks }] : [];
}

// A quote, a callout or a highlight block (stage P2e): a quote holds any block, a GitHub alert (`alert`) one where the
// page has those (else an Obsidian callout of its type where the page has those, else a quote of its blocks); Gallery's
// callout is GitHub's alert (a note) or Obsidian's callout (a note) where the page has one of them; a highlight block,
// and a callout on a page of neither, a quote of what it holds. A highlight block's icon goes.
function setApart(block, state) {
  const { profile } = state;
  if (block.type === "highlight" && (offersBlock(profile, "highlight") || offersBlock(profile, "obsidianCallout"))) return highlight(block, state);
  if (offersBlock(profile, block.type) && block.type !== "quote") return [{ ...block, blocks: flow(block.blocks, state) }];
  const held = flow(block.blocks, state).filter((each) => each.type !== "icon");
  const alert = block.type === "callout" ? "note" : block.type === "quote" && block.alert ? String(block.alert).toLowerCase() : null;
  if (alert && offersBlock(profile, "githubAlert") && held.length) return [{ type: "quote", ...idOf(block), alert: ALERT_TYPES.has(alert) ? alert : "note", blocks: held }];
  if (alert && offersBlock(profile, "obsidianCallout")) return [{ type: "obsidianCallout", ...idOf(block), callout: alert, html: "", blocks: held }];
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
  const looks = hasFeature(profile, "color") ? keptLooks(names.join(" "), profile) : hasFeature(profile, "highlightColor") && background ? `doc-highlight-${background}` : "";
  return [{ type: "highlight", ...idOf(block), ...(looks ? { color: looks } : {}), blocks: [...(emoji ? [{ type: "icon", icon: emoji }] : []), ...held] }];
}

// A table as Markdown has one: no merged cell, no list or picture in a cell, its header row on, no header column,
// widths, numbers or chart key; a column aligned as its header cell is (CELL_ALIGN_CLASSES), the header row's look the
// view's (bold on gray).
function table(block, state) {
  const { profile } = state;
  if (hasFeature(profile, "tableMerge") && hasFeature(profile, "tableWidths")) return block;
  const rows = block.rows ?? [];
  const grid = [];
  const looks = [];
  rows.forEach((row, r) => {
    let column = 0;
    grid[r] ??= [];
    looks[r] ??= [];
    row.forEach((cell, index) => {
      while (grid[r][column] !== undefined) column++;
      const [down, across] = block.spans?.[r]?.[index] ?? [1, 1];
      for (let dr = 0; dr < down; dr++) {
        for (let dc = 0; dc < across; dc++) {
          grid[r + dr] ??= [];
          looks[r + dr] ??= [];
          grid[r + dr][column + dc] = dr === 0 && dc === 0 ? cell : "";
          looks[r + dr][column + dc] = dr === 0 && dc === 0 ? block.looks?.[r]?.[index] ?? "" : "";
        }
      }
      column += across;
    });
  });
  const columns = Math.max(1, ...grid.map((row) => row.length));
  const aligns = Array.from({ length: columns }, (_, column) => String(looks[0]?.[column] ?? "").split(/\s+/).find((name) => ALIGN.test(name)) ?? null);
  const cells = grid.map((row) => Array.from({ length: columns }, (_, column) => cellWords(row[column] ?? "", state)));
  const header = ["doc-bold", "doc-highlight-gray"];
  return {
    type: "table", ...idOf(block),
    rows: cells,
    header: true,
    looks: cells.map((row, r) => row.map((_, column) => [...(r === 0 ? header : []), ...(aligns[column] ? [aligns[column]] : [])].join(" "))),
  };
}

/** A table cell's inline HTML degraded to what `profile` has (its lists its lines, its pictures their words: table()). */
export const degradeCell = (html, profile) => (profile ? cellWords(html, { profile, dropped: 0 }) : html);

// A cell's words: its lists its lines (each item "- ", or its number, before its words), its pictures gone but for
// their words (alt), each line a <br> apart.
function cellWords(html, state) {
  let text = String(html);
  if (!hasFeature(state.profile, "tableCellLists")) text = listsAsLines(text);
  if (!hasFeature(state.profile, "tableCellPictures")) text = text.replace(/<img\b[^>]*>/gi, (tag) => escapeText(decoded(/\balt="([^"]*)"/i.exec(tag)?.[1] ?? "")));
  return degradeInline(text, state.profile).replace(/^(?:<br\s*\/?>)+|(?:<br\s*\/?>)+$/g, "");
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
// src/formats/markdown/pictures.mjs); its caption a paragraph after it.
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
  if (hasFeature(profile, "imageCrop") && block.original) Object.assign(kept, { original: block.original, crop: block.crop });
  if (hasFeature(profile, "imageCaption")) return [{ ...kept, ...(block.caption ? { caption: block.caption } : {}) }];
  const caption = words(block.caption ?? "", state);
  return [kept, ...(hasWords(caption) ? [{ type: "paragraph", html: caption }] : [])];
}

// A file, a bookmark or an embed: a paragraph of its link, or of its words where its address is no web one; none for
// one that says nothing.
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
 * superscript or subscript, a <mark> and a color (the kit's ink classes) taken off, their words kept; a link shown with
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
  const script = hasFeature(profile, "script") || Boolean(fileFormats?.script);
  const mentions = hasFeature(profile, "mentions");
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
    else if ((name === "sup" || name === "sub") && !script) open = end = "";
    else if (name === "mark" && !color && !fileFormats?.mark) open = end = "";
    else if (name === "a" && classes.includes("doc-link-mention") && !mentions) {
      const href = attrOf(attrs, "href");
      mention = true;
      if (href === null) skip = true; // one left empty: nothing to read
      else if (WEB.test(decoded(href))) open = `<a href="${escapeAttribute(decoded(href))}">`;
      else open = end = "";
    } else if (name === "a" && classes.includes("doc-dialog-trigger") && !cards) open = end = "";
    else if (inMention && (name === "img" || classes.includes("doc-link-mention-icon"))) {
      skip = !token.void; // its icon: the link's words alone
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

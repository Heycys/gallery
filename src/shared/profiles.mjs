// What a page may make: its capability profile (docs/editor.md
// "Profiles"). A page's edit map names it (`profile`, src/editor/formats.mjs: null for a Gallery document, "markdown" for
// a local folder's Markdown document); the page asks it at every way in to a change (src/editor/page/profile.mjs holds
// the page's), and the Markdown writer and the page's paste degrade what is outside it by one function
// (src/shared/degrade.mjs). Pure data: the browser and the server read it alike.
//
// A profile is the block types a page offers (the "/" menu, 在下方新建, the handle's grid, a conversion, a Markdown
// shortcut) and what it does not have of the rest, by FEATURES. No profile (null) has everything.

/** What a profile may leave out besides block types, each a closed name the page's tools ask by. */
export const FEATURES = {
  underline: "underline (the format bar's, Ctrl+U)",
  color: "colors and backgrounds: of words and of blocks (a table's cells': tableColor)",
  highlight: "a highlight of words with no color panel (an Obsidian vault's ==…==, the format bar's 高亮; a page of colors has it among them)",
  script: "superscript and subscript",
  codeMarks: "a mark on part of an inline code's words, inside the code (a Markdown code span holds words alone: a mark there takes the whole code)",
  align: "a block's alignment (a text block's; a table's frame: tableAlign)",
  indent: "a text block's indent",
  columns: "blocks side by side (分栏: the block menu's rows, a drag to a block's edge)",
  sections: "sections (分区)",
  mentions: "page blocks and links shown with their icon (the \"@\" menu, the \"/\" menu's 页面, a pasted chip)",
  linkViews: "a link's views (显示为: 标题, 图标, 书签)",
  files: "a block of a file that is no picture (dropped or pasted)",
  sizes: "a block's size set by dragging or its menu (a code block's height, a card's width; a table's: tableSize)",
  imageCaption: "an image's caption",
  imageWidth: "an image's width (its corners, 同步宽度, 恢复原始大小)",
  imageAlign: "an image's alignment",
  imageCrop: "cropping an image",
  codeTitle: "a code block's title",
  codeFold: "folding a code block and its lines' structures",
  codeWrap: "a code block's wrap switch",
  tableHeaderRow: "switching a table's header row (on is the only way a Markdown table has)",
  tableHeaderColumn: "a table's header column",
  tableMerge: "merging a table's cells",
  tableWidths: "a table's column widths (an edge's strip, 均分列宽, 自动调整列宽, 一键优化, 宽表格)",
  tableCellLists: "lists in a table's cell",
  tableCellPictures: "pictures in a table's cell",
  tableCellLooks: "a table cell's own look: its bold, its vertical alignment, an alignment of its own (a column's is a column's)",
  tableColor: "a table cell's color (its text's or its background)",
  tableAlign: "a table frame's alignment (centred, at the right)",
  tableSize: "a table's width and height set by dragging or its menu (铺满正文宽度, 恢复默认大小)",
  offlinePictures: "a picture from the web kept in the document's folder alone (one the server cannot download is none: never its web address)",
  highlightColor: "a highlight block's background color (a Markdown page's has it where it has no other color: `[!highlight|yellow]`)",
  blockIconPictures: "a block's icon of the 图标 tab or a picture (a highlight block's: a Markdown file writes an emoji alone, `> [!highlight] 💡`)",
};

// A local folder's Markdown documents (2.4 of the plan): what Markdown writes. Gallery's own callout is none of it:
// in its place GitHub's alert (`> [!NOTE]`, stage P2e), or in an Obsidian vault (the folder's dialect `obsidian`)
// Obsidian's callout (`> [!note] 标题`), the page's 提示块 either way, each drawn as its own platform draws it. Its
// highlight block is (md-highlight, the user's 2026-12-17: "Markdown 文档也支持高亮块，很常用"), written `> [!highlight] 💡`,
// its emoji and its background color (`highlightColor`, `[!highlight|yellow]`) with it, but in a vault, where that is
// Obsidian's callout of type highlight (a highlight block pasted there one: src/shared/degrade.mjs).
const BASE = ["paragraph", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6", "item", "bullets", "numbers", "todo", "quote", "code", "math", "table", "divider", "image"];
// A task among other items (GFM's `- [ ]` among plain items, or in a numbered list: `taskItem`, li[data-md-task]) is a
// Markdown page's too: a to-do there is the item's (an item turned into one stays in its list), in a Gallery document
// its list's (a to-do list).
// An image's width and side are a Markdown page's too (md-blocks, 2026-12-13; the user's word: md里面的图片…尽可能不要阉割，
// 和gallery尽可能一样): written as the HTML GitHub and Obsidian both read (`<p align="center"><img … width="240"></p>`:
// src/formats/markdown/pictures.mjs). So are a table's looks (the same words: 表格也是…当然md记录不了那么多元信息，那就是
// 统一记录到md别的地方): its column widths, header column, cells' colors and own looks, its frame's place and size, kept in
// the file's note of them (an HTML comment at its end: src/formats/markdown/table-looks.mjs). What a table holds beyond
// GFM (a merged cell, a list or a picture in a cell, no header row) stays none of a Markdown page's.
const MARKDOWN_HAS = new Set(["imageWidth", "imageAlign", "tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize", "highlightColor"]);
// What a Markdown page keeps aside (`aside`): a table's looks, in the note. A table made there, or pasted, starts with
// none of them (a table as GFM writes one, the kit's widths: no note for a table no one gave a look), as before.
const ASIDE = new Set(["tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize"]);
const MARKDOWN = { name: "markdown", blocks: new Set([...BASE, "githubAlert", "highlight", "taskItem"]), denies: new Set(Object.keys(FEATURES).filter((feature) => !MARKDOWN_HAS.has(feature))), aside: ASIDE };
// A vault's Markdown writes a highlight too (==…==, Obsidian's: the alignment's S5), which no other Markdown does.
const OBSIDIAN = { name: "markdown", dialect: "obsidian", blocks: new Set([...BASE, "obsidianCallout", "taskItem"]), denies: new Set([...MARKDOWN.denies, "highlightColor"].filter((feature) => feature !== "highlight")), aside: ASIDE };

/**
 * The block types that are Markdown's alone: no page without a profile (a Gallery document) offers them where a block is
 * made or turned (the "/" menu, 在下方新建, the handle's grid, a conversion, a shortcut): a Gallery document has its own
 * 提示块 (callout) there, and an item turned into a to-do turns its list. What they make it still takes as it is (md-quote-types,
 * 2026-12-14): a quote's 类型 in its block menu makes a GitHub alert or an Obsidian callout of a quote (src/editor/page/profile.mjs
 * quoteFamily, components/quote/page.mjs), and a task among other items (li[data-md-task], a Markdown file's made a Gallery
 * document) is ticked, typed in, split and dragged as on a Markdown page.
 */
export const PROFILE_ONLY = new Set(["githubAlert", "obsidianCallout", "taskItem", "heading5", "heading6"]);

const PROFILES = { markdown: MARKDOWN };

/**
 * The profile named `name` (an edit map's `profile`), or null: everything. `dialect` (the edit map's: { obsidian }): a
 * Markdown page of an Obsidian vault offers Obsidian's callout where any other offers GitHub's alert.
 */
export const profileOf = (name, dialect = null) => {
  if (typeof name !== "string" || !Object.hasOwn(PROFILES, name)) return null;
  return name === "markdown" && dialect?.obsidian ? OBSIDIAN : PROFILES[name];
};

/** Whether `profile` offers block type `type` (a type of the editor's registry, "type:variant" a variant of it). */
export const offersBlock = (profile, type) => {
  const base = String(type).split(":")[0];
  return profile ? profile.blocks.has(base) : !PROFILE_ONLY.has(base);
};

/** Whether `profile` keeps `feature` aside (a Markdown page's table looks, in the file's note): a block made new starts without it. */
export const keptAside = (profile, feature) => {
  if (!Object.hasOwn(FEATURES, feature)) throw new Error(`no feature ${feature}`);
  return Boolean(profile?.aside?.has(feature));
};

/** Whether `profile` has `feature` (a name of FEATURES). */
export const hasFeature = (profile, feature) => {
  if (!Object.hasOwn(FEATURES, feature)) throw new Error(`no feature ${feature}`);
  return !profile || !profile.denies.has(feature);
};

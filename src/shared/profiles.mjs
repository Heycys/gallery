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
  underlineLooks: "an underline's own color and weight (the format bar's line panel: a Markdown page's underline is <u>, the text's color, thin)",
  color: "colors and backgrounds of words (the format bar's 文字颜色)",
  blockColor: "colors and backgrounds of blocks (the block menu's 颜色; a table's cells': tableColor; a highlight block's background: highlightColor)",
  highlight: "a highlight of words at one click (an Obsidian vault's ==…==, the format bar's 高亮; a Gallery document has it among the colors)",
  script: "superscript and subscript",
  codeMarks: "a mark on part of an inline code's words, inside the code (a Markdown code span holds words alone: a mark there takes the whole code)",
  align: "a block's alignment (a text block's; a table's frame: tableAlign)",
  indent: "a text block's indent",
  columns: "blocks side by side (分栏: the block menu's rows, a drag to a block's edge)",
  sections: "sections (分区)",
  mentions: "page blocks and links shown with their icon (the \"@\" menu, the \"/\" menu's 页面, a pasted chip)",
  linkViews: "a link's views (显示为: 标题, 图标, 书签)",
  files: "a block of a file that is no picture (dropped or pasted)",
  cardParts: "what a file's, a bookmark's and an embed's link has not: a caption, a file's size, a bookmark's icon and cover (a Markdown page's card is its link alone, a caption a paragraph after it)",
  sizes: "a block's size set by dragging or its menu (a card's width; a table's: tableSize; a code block's height is the reader's on every page, never in the file)",
  imageCaption: "an image's caption",
  captionMarks: "formats, links and formulas in an image's caption (a Markdown page's is plain words: its figure's <figcaption>)",
  detailsTitleMarks: "formats, links and formulas put in a disclosure's title by the editor (on a Markdown page none: its <summary> shows and keeps those the file has)",
  imageWidth: "an image's width (its corners, 同步宽度, 恢复原始大小)",
  imageAlign: "an image's alignment",
  imageCrop: "cropping an image",
  codeTitle: "a code block's title",
  codeFold: "folding a code block and its lines' structures",
  codeWrap: "a code block's wrap switch (the reader's, never in the file: src/shared/code-view.mjs)",
  tableHeaderRow: "switching a table's header row (a Markdown page's switched off: its note's `headerRow: false`)",
  tableHeaderColumn: "a table's header column",
  tableMerge: "merging a table's cells (a Markdown page's: GFM's slots, the note's `merged`)",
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

// A local folder's Markdown documents (2.4 of the plan): what Markdown writes. Its 提示块 is Gallery's callout (0.5.2's
// notes 6.2: the same block as a Gallery document's), of one of GitHub's five types (`> [!WARNING]`) or of
// none (`> [!callout]`, Gallery's word; its fill no color of the file's); in an Obsidian vault (the folder's
// dialect `obsidian`) Obsidian's callout (`> [!note] 标题`), drawn as Obsidian draws it. A callout with a title, of any type,
// that a file outside a vault has (`> [!info]- 标题`: md-forms, 0.5.5) is the page's as it is (`keeps`: edited, cut, copied and
// put back there), offered nowhere: a new one is Gallery's callout, which GitHub shows. Its
// highlight block is (md-highlight, the user's 2026-12-17: "Markdown 文档也支持高亮块，很常用"), written `> [!highlight] 💡`,
// its emoji and its background color (`highlightColor`, `[!highlight|yellow]`) with it, but in a vault, where that is
// Obsidian's callout of type highlight (a highlight block pasted there one: src/shared/degrade.mjs).
// Its 可视化块 (`visual`, 0.5.2's md-visual-blocks) is a code block of the language gallery: a fence ```gallery, its HTML drawn by the
// page (src/render/kit/visual.js), in a vault too.
const BASE = ["paragraph", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6", "item", "bullets", "numbers", "todo", "quote", "code", "visual", "math", "table", "divider", "image", "file", "bookmark", "embed"];
// A task among other items (GFM's `- [ ]` among plain items, or in a numbered list: `taskItem`, li[data-md-task]) is a
// Markdown page's too: a to-do there is the item's (an item turned into one stays in its list), in a Gallery document
// its list's (a to-do list).
// An image's width and side are a Markdown page's too (md-blocks, 2026-12-13; the user's word: md里面的图片…尽可能不要阉割，
// 和gallery尽可能一样): written as the HTML GitHub and Obsidian both read (`<p align="center"><img … width="240"></p>`:
// src/formats/markdown/pictures.mjs). So are a table's looks (the same words: 表格也是…当然md记录不了那么多元信息，那就是
// 统一记录到md别的地方): its column widths, header column, cells' colors and own looks, its frame's place and size, kept in
// the file's note of them (an HTML comment at its end: src/formats/markdown/table-looks.mjs). So, since 0.5.2
// (052-md-table-merge: the user's 表格合并关系 among what goes with the file), are its merged cells and its header row
// switched off (`tableMerge`, `tableHeaderRow`): GFM writes a merged cell's slots, its words in the first and the others
// empty, and the file's first row as GFM's header row, the note saying the merge and the header row off. So (052-md-table-cells:
// the user's 在单元格内编辑列表和图片) are a list and a picture in a cell (`tableCellLists`, `tableCellPictures`): words of the
// cell's, never the note's, written as GitHub and Obsidian both draw them there, <ul><li>…</li></ul> (<ol>) and ![alt](src) (a
// width's <img src alt width>): src/formats/markdown/render.mjs reads them, words.mjs writes them.
// So, since 0.5.2 (052-md-image: the user's 图片…裁剪…绑定图注), are an image's caption and crop (`imageCaption`, `imageCrop`):
// its caption HTML's figure (`<figure>`, its picture, `<figcaption>`: what GitHub and Obsidian both show), plain words
// (`captionMarks` none), its crop the cropped picture written as any, what it was cropped from in the file's note.
// A code block's wrap switch is a Markdown page's too (0.5.2, 03 §4): what it does is the reader's reading state, kept in this
// browser and never in the file (src/editor/page/view-state.mjs), as its height dragged is on every page (not a size of
// FEATURES' sizes). So, since 0.5.2's notes 6.4, are its title (`codeTitle`: its fence's `title="demo.py"`, its row hidden by
// `showtitle=false`, src/shared/code-fence.mjs) and its folds (`codeFold`: a block whose title row shows, the reader's).
// So, since 0.5.2's notes 6.5, is a disclosure (折叠列表, `details`): GitHub's `<details><summary>标题</summary>`, a blank line, its
// blocks, a blank line, `</details>` (src/formats/markdown/wraps.mjs), every other spelling of it read too, a new one's title plain
// words and the formats a file's title has shown and kept (`detailsTitleMarks` none: no new one put in), whether it
// is open the file's `open` where the reader starts (opening and closing it the reader's: src/editor/page/view-state.mjs).
// So, since 0.5.2's notes 6.5 (052-md-links), are a file, a bookmark, an embed and a page block (`files`, `linkViews`, `mentions`): a
// link as any, an annotation right after it saying what it shows (`[报告.pdf](附件/报告.pdf)<!-- gallery:file -->`, `<!-- gallery:bookmark -->`,
// `<!-- gallery:embed -->`, `<!-- gallery:mention -->`: src/formats/markdown/render.mjs cardOf), a bookmark's description its link's
// title; what the link has no words for (a caption, a file's size, a bookmark's icon and cover: `cardParts`) none of it.
// So, since 0.5.2's notes 6.5 (052-md-align), are a paragraph's and a heading's alignment and indent (`align`, `indent`): a run of
// them side by side of one alignment and indent wrapped in `<div align="center">`, a blank line, their blocks, a blank line, `</div>`, an
// indent its `style="margin-left: 2em"` (a level two ems: src/formats/markdown/wraps.mjs), what GitHub and Obsidian both read (an indent
// Obsidian's alone).
// So, since 0.5.2's notes 6.5 (052-md-marks: the user's 补齐下划线、文字颜色和背景色), are an underline and the colors of words
// (`underline`, `color`): `<u>字</u>` (a file's `<ins>` read so too), `<span style="color: #…">` and `<span style="background-color:
// #…">` of the light value of one of Gallery's nine colors (src/shared/colors.mjs; a yellow background `<mark>`, a vault's ==…==
// of Obsidian's six), read back as Gallery's colors (src/formats/markdown/render.mjs htmlFormat). An underline's own color and
// weight (`underlineLooks`) none: a file's underline is its text's, thin. A block's colors (`blockColor`) none either: the plan
// names words' alone.
const MARKDOWN_HAS = new Set(["align", "indent", "imageWidth", "imageAlign", "imageCaption", "imageCrop", "tableMerge", "tableHeaderRow", "tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize", "highlightColor", "tableCellLists", "tableCellPictures", "codeWrap", "codeTitle", "codeFold", "files", "linkViews", "mentions", "underline", "color"]);
// What a Markdown page keeps aside (`aside`): a table's looks, in the note. A table made there, or pasted, starts with
// none of them (a table as GFM writes one, the kit's widths: no note for a table no one gave a look), as before.
const ASIDE = new Set(["tableWidths", "tableHeaderColumn", "tableCellLooks", "tableColor", "tableAlign", "tableSize"]);
const MARKDOWN = { name: "markdown", blocks: new Set([...BASE, "callout", "highlight", "details", "taskItem"]), denies: new Set(Object.keys(FEATURES).filter((feature) => !MARKDOWN_HAS.has(feature))), aside: ASIDE, keeps: new Set(["obsidianCallout"]) };
// A vault's Markdown writes a highlight too (==…==, Obsidian's: the alignment's S5), which no other Markdown does: the format
// bar's 高亮 (yellow at a click), beside the colors' panel since 052-md-marks.
const OBSIDIAN = { name: "markdown", dialect: "obsidian", blocks: new Set([...BASE, "obsidianCallout", "details", "taskItem"]), denies: new Set([...MARKDOWN.denies, "highlightColor"].filter((feature) => feature !== "highlight")), aside: ASIDE };

/**
 * The block types that are Markdown's alone: no page without a profile (a Gallery document) offers them where a block is
 * made or turned (the "/" menu, 在下方新建, the handle's grid, a conversion, a shortcut): a Gallery document has its own
 * 提示块 (callout) there, and an item turned into a to-do turns its list. What they make it still takes as it is (md-quote-types,
 * 2026-12-14): an Obsidian callout (a vault's Markdown made a Gallery document, one pasted) keeps its 类型 (components/quote/page.mjs),
 * and a task among other items (li[data-md-task], a Markdown file's made a Gallery document) is ticked, typed in, split and
 * dragged as on a Markdown page.
 */
export const PROFILE_ONLY = new Set(["obsidianCallout", "taskItem", "heading5", "heading6"]);

const PROFILES = { markdown: MARKDOWN };

/**
 * The profile named `name` (an edit map's `profile`), or null: everything. `dialect` (the edit map's: { obsidian }): a
 * Markdown page of an Obsidian vault offers Obsidian's callout where any other offers Gallery's (GitHub's alerts and `[!callout]`).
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

/**
 * Whether a page of `profile` holds blocks of type `type`: what it offers, and what its files may have that it offers nowhere
 * (a callout with a title on a Markdown page of no vault: `keeps`).
 */
export const holdsBlock = (profile, type) => offersBlock(profile, type) || Boolean(profile?.keeps?.has(String(type).split(":")[0]));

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

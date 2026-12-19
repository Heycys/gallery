import { hasFeature, keptAside, offersBlock, profileOf } from "../../shared/profiles.mjs";

// The page's capability profile (docs/editor.md "Profiles"; src/shared/profiles.mjs): what its edit map says (`profile`:
// none for a Gallery document, "markdown" for a local folder's Markdown document), set once as the page starts
// (editor.mjs, before any tool is made). Every way in to a change asks here and nowhere else: the types a block can
// be turned into or made as (convert.mjs takesType, under the "/" menu, 在下方新建, the handle's grid, a conversion,
// the format bar's types and a Markdown shortcut), the format bar and its brush, a paste (clipboard/: the blocks
// degraded by src/shared/degrade.mjs, the marks by core.mjs markOf), a drag to a block's edge (drag/), the table's
// tools (table/), an image's and a code block's (components/image/, components/code/: what the kit draws of a code
// block the profile has no use for hidden there), what is dropped in
// (drop-in/), the "@" menu and the "/" menu's 页面, the colors, alignment and indent (block-menu/, align.mjs) and
// the sizes dragged (resize/). Without a profile every answer is yes, as before profiles were.

let current = null;
let family = "github";

/**
 * The page's profile from its edit map's `profile` and `dialect` (editor.mjs, once, as the page starts, before any tool
 * is made): a Markdown page of an Obsidian vault offers Obsidian's callout where another offers GitHub's alert. The
 * dialect is the folder's, a Gallery document's map says it too (its quotes' types: quoteFamily).
 */
export function setProfile(name, dialect = null) {
  current = profileOf(name, dialect);
  family = dialect?.obsidian ? "obsidian" : "github";
  if (current) document.documentElement.setAttribute("data-ge-profile", current.name);
  else document.documentElement?.removeAttribute("data-ge-profile");
}

/**
 * Whose types a quote's block menu lists (its 类型: components/quote/page.mjs), on a Markdown page and a Gallery document
 * alike: "obsidian" in an Obsidian vault (the folder's dialect, the edit map's), Obsidian's callouts; else "github", GitHub's
 * alerts. A quote that is one of the other family's already lists its own family's (the quote's own mark says which).
 */
export const quoteFamily = () => family;

/** The page's profile (src/shared/profiles.mjs), or null: everything. */
export const pageProfile = () => current;

/**
 * Whether the page's tasks have Obsidian's statuses (`- [/] x`: a vault's Markdown page, src/formats/markdown/obsidian-tasks.mjs):
 * Markdown pasted there reads `- [/] x` as a done task of that status, and a task pasted of one keeps it (li[data-md-task-char]:
 * clipboard/import/markdown.mjs fromMarkdown, components/list/index.mjs build). Nowhere else (a Gallery document of a vault too).
 */
export const taskStatuses = () => current?.dialect === "obsidian";

/** Whether the page offers block type `type` ("type:variant" a variant of it). */
export const offers = (type) => offersBlock(current, type);

/** Whether the page has `feature` (src/shared/profiles.mjs FEATURES). */
export const allows = (feature) => hasFeature(current, feature);

/** Whether the page keeps `feature` aside (a Markdown page's table looks, its file's note): a block made new or pasted starts without it. */
export const aside = (feature) => keptAside(current, feature);

/** Whether a file dropped or pasted may make a block here: a picture always, another file where blocks of files are. */
export const takesFile = (file) => allows("files") || /^image\//.test(file?.type ?? "");

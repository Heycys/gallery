import { svg } from "../icons.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { flowRows, labeled, prefixed } from "../read-rows.mjs";
import { ALERT, ALERT_TYPES, CALLOUT, CALLOUT_BUTTON, CALLOUT_FOLD, CALLOUT_HEAD, CALLOUT_LABEL_AT, CALLOUT_META, CALLOUT_TYPE, calloutBrackets } from "../../../shared/components/markdown.mjs";

// 引用块: a blockquote, a box of blocks (since stage P2e of the local folders' plan: its paragraphs, and any block a
// list item holds, a list, code, a heading, a quote…, as Notion's quote holds children). Its paragraphs are its
// lines: a paragraph turned into a quote joins the quote right before or after it; an empty quote paragraph leaves the
// quote on Enter, as a paragraph, and so does Backspace at the start of its first (`resettable`, typing/leave.mjs), and
// one turned into body text; one turned into another block the quote holds stays in it (convert.mjs).
// A quote may be GitHub's alert (data-md-alert: its type, the block menu's 类型, page.mjs; on a Gallery document too, its
// folder's platform's types there), which on a Markdown page of no Obsidian vault the "/" menu's 提示块 makes (`githubAlert`),
// and which the kit draws as GitHub does.
// Or, in an Obsidian vault, Obsidian's callout (`obsidianCallout`: data-md-callout its type, the same 类型 of its block
// menu): a quote too (the user's 2026-12-17: "应该要统一成就是引用块，只是引用块多了一个类型选项"), never a disclosure's
// shell; its title row first in it (div.doc-md-callout-title, no block), its label the callout's own words (a text block of
// the quote's, `calloutTitle`), its blocks straight in it after that row, in a box of its own kind (`mdCallout`: what a
// quote holds; its first block is a block of its own, the title row standing above it). One whose file writes a fold sign
// (data-md-fold: `-` folded, `+` open) has the kit's fold button in its title row (runtime/callout.js), which opens and
// closes it on the page alone, never in the file, as Obsidian does; one with none does not fold and has no button.
//
// Where the engines reach it (src/editor/page/ unless named): typing/ (Enter, Backspace; Enter in a callout's title:
// page.mjs `keys`), convert.mjs (joining and splitting quotes, "> "), clipboard/own/ (`clipboard`), commit.mjs, ../source/
// (a callout's title row, which is no unit: units.mjs, blocks.mjs).
// Its look: the kit's styles/flow.css (src/render/kit/), an alert's and a callout's its markdown.css.

// A new GitHub alert, as core.mjs newContainer makes a quote, marked a note: a paragraph in it (the caret's).
function newAlert({ doc, put, paragraph, text = "" }) {
  const quote = doc.createElement("blockquote");
  for (const [name, value] of [["data-ge-new", ""], ["data-ge-type", "quote"], ["data-ge-unit-kind", "quote"], ["data-ge-box", ""], ["data-ge-box-kind", "quote"], ["data-ge-pure", ""], [ALERT, "note"]]) quote.setAttribute(name, value);
  const words = paragraph();
  if (text) words.textContent = text;
  quote.append(words);
  put(quote);
  return words;
}

// A GitHub alert's type in gallery read's row, as Markdown writes it (" [!WARNING]"; "" for a plain quote).
const alertSaid = (quote) => (quote.getAttribute(ALERT) ? ` [!${quote.getAttribute(ALERT).toUpperCase()}]` : "");

// The 提示块 of a Markdown page: a box whose left side is a bar, the "i" of a note in it.
/** A plain quote's icon (its type's, and 无类型's in the block menu's 类型: page.mjs). */
export const QUOTE_ICON = svg('<path d="M4.75 5v10"/><path d="M8.5 7h8M8.5 10h8M8.5 13h5"/>');
const ALERT_ICON = svg('<path d="M4.75 4.5v11"/><circle cx="12" cy="10" r="4.75"/><path d="M12 9.6v2.65"/><path d="M12 7.75h.01"/>');
// The 提示块 of a Markdown page in a vault: a rounded box, its title's line at the top, an arrow at its right.
const CALLOUT_MENU_ICON = svg('<rect x="3.25" y="3.75" width="13.5" height="12.5" rx="2.5"/><path d="M6.25 7.5h5"/><path d="m12.75 6.75 1 1 1-1"/><path d="M6.25 11h7.5M6.25 13.5h5"/>');

/** An Obsidian callout's label (its title's words: a text block of the quote's), or null for a quote that is none. */
export const calloutTitle = (quote) => (quote?.getAttribute?.(CALLOUT) !== null && quote?.getAttribute?.(CALLOUT) !== undefined ? quote.querySelector(CALLOUT_LABEL_AT) : null);

/** An Obsidian callout's type, metadata and fold sign, as the clipboard carries them ({} for a quote that is none). */
export const calloutOf = (node) => {
  const callout = node.getAttribute(CALLOUT);
  const meta = node.getAttribute(CALLOUT_META);
  const fold = node.getAttribute(CALLOUT_FOLD);
  return callout !== null ? { callout, ...(meta !== null ? { meta } : {}), ...(fold === "-" || fold === "+" ? { fold } : {}) } : {};
};

// What a callout's row in gallery read says: its type, fold sign and title as Markdown writes them (引用块 [!tip]- 标题).
const calloutSaid = (node, view) => {
  const fold = node.el.getAttribute(CALLOUT_FOLD);
  const title = calloutTitle(node.el);
  const named = (title && view.tools.own(title)) || "";
  return ` ${calloutBrackets(node.el.getAttribute(CALLOUT), node.el.getAttribute(CALLOUT_META))}${fold === "-" || fold === "+" ? fold : ""}${named ? ` ${named}` : ""}`;
};

// An Obsidian callout's `clipboard` (its type's, and its unit's: a quote unit marked with its type, `of`): written as a
// disclosure's writer writes a callout (clipboard/own/writers.mjs: `> [!type]± title`, its blocks under the mark). Its
// description is the quote type's hooks' (`describe`, `endsIn` below: a unit's hooks are its kind's first type's).
const describedCallout = (node, { holding, serializeInner }, blocks = holding(node) ?? []) => {
  const title = calloutTitle(node);
  return { type: "obsidianCallout", html: title ? serializeInner(title) : "", ...calloutOf(node), blocks };
};
const CALLOUT_CLIPBOARD = {
  kind: "disclosure",
  read: (unit) => ({ title: calloutTitle(unit), content: unit, ...calloutOf(unit) }),
  check: (block, { container, string }) => container(block) && string(block.html) && typeof block.callout === "string" && CALLOUT_TYPE.test(block.callout) && (block.meta === undefined || (typeof block.meta === "string" && !/[\]\r\n]/.test(block.meta))) && [undefined, "-", "+"].includes(block.fold),
  text: (block, lines) => [block.html, ...lines(block.blocks)],
};

export default {
  name: "quote",
  listed: () => t("引用块"),
  // A callout's fold button (the kit's, in its title row) works while the page is edited: it says nothing.
  readOnly: [{ rank: 10, at: `.${CALLOUT_BUTTON}, .${CALLOUT_HEAD}`, says: null }],
  units: {
    quote: { name: t("引用块"), match: [{ rank: 170, tag: "blockquote" }], removedEmpty: true, emptyIsNothing: true,
      // A GitHub alert's type and an Obsidian callout's (the block menu's 类型, a Markdown page's and a Gallery document's),
      // which the page writes as any attribute.
      attributes: { [ALERT]: (value) => ALERT_TYPES.includes(value), [CALLOUT]: (value) => CALLOUT_TYPE.test(value) },
      // An Obsidian callout copied and written out as one (its type's clipboard), any other quote as a quote.
      clipboard: { of: (unit) => (unit.getAttribute?.(CALLOUT) !== null && unit.getAttribute?.(CALLOUT) !== undefined ? CALLOUT_CLIPBOARD : null) },
      // gallery read (../read-rows.mjs): a ── row (a GitHub alert's type as Markdown writes it: 引用块 [!WARNING]; a
      // callout's with its fold sign and title: 引用块 [!tip]- 标题), then its blocks behind "> ".
      read: {
        name: "引用块",
        rows: (node, view) => labeled(node, `引用块${node.el.getAttribute(CALLOUT) !== null ? calloutSaid(node, view) : alertSaid(node.el)}${view.tools.looks(node.el, { skip: [ALERT, CALLOUT, CALLOUT_META, CALLOUT_FOLD, "data-md-folded"] })}`, prefixed(flowRows(node.children, view), "> ")),
        title: (node, view) => (calloutTitle(node.el) ? view.tools.plain(calloutTitle(node.el)) : undefined),
        words: (node, view) => [calloutTitle(node.el) ? view.tools.words(calloutTitle(node.el)) : "", ...view.flowWords(node.children)],
        data: (node, view) => (node.el.getAttribute(ALERT) ? { alert: node.el.getAttribute(ALERT) }
          : node.el.getAttribute(CALLOUT) !== null ? { title: calloutTitle(node.el) ? view.tools.words(calloutTitle(node.el)) : "", ...calloutOf(node.el) } : null),
      } }, // no color: a paragraph turned into a quote is joined to it, its color staying the paragraph's
  },
  boxes: {
    quote: { role: "quote", name: t("引用块"), firstLineActs: true, selectAll: { content: true } }, // its first paragraph shows its handle
    // An Obsidian callout's: what a quote holds, its first block one of its own (its title row stands above it, the
    // callout's handle beside that row); under its last block its padding (endIsPadding).
    mdCallout: { role: "quote", name: t("引用块"), endIsPadding: true, selectAll: { content: true } },
  },
  placeholders: { title: t("引用块标题") },
  hosts: {
    // An Obsidian callout's title: its words alone (a text block's formats, no block), empty too (the kit shows its type's
    // name there, data-md-default; the page says 引用块标题 when it is empty but for a line break).
    calloutTitle: { name: t("引用块标题"), opensBefore: true, caps: () => ["empty"], parts: [["quote", "title"]], untitled: true },
  },
  types: {
    quote: {
      turn: 13, menu: ["basic", 13],
      tag: "blockquote", kind: "quote", box: "quote", leaf: "paragraph", wraps: true, resettable: true, container: `blockquote:not([${CALLOUT}])`, holder: 2,
      // Its paragraph turned into another block it holds stays in it (convert.mjs), unless it is its one line (the quote
      // becomes the block, as Notion's quote of no children turns); in a GitHub alert always (its own line is its mark).
      keeps: (quote) => quote.children.length > 1 || quote.hasAttribute(ALERT),
      // Its blocks, an alert's type with them (`alert`), which a Markdown page keeps and any other degrades (src/shared/degrade.mjs).
      clipboard: {
        kind: "quote",
        read: (unit) => ({ alert: unit.getAttribute(ALERT) }), // what writes it out: its type (writers.mjs)
        // (An Obsidian callout its own type, its title and blocks: describedCallout.)
        describe(node, helpers) {
          if (node.localName !== "blockquote") return undefined;
          if (node.hasAttribute(CALLOUT)) return describedCallout(node, helpers);
          const blocks = helpers.holding(node);
          const alert = node.getAttribute(ALERT);
          return blocks ? { type: "quote", ...(alert ? { alert } : {}), blocks } : null;
        },
        // A selection ending in a callout: the callout, its blocks the selection's in it.
        endsIn: (unit, helpers) => (unit.localName === "blockquote" && unit.hasAttribute(CALLOUT) ? [describedCallout(unit, helpers, helpers.blocksIn([unit]))] : undefined),
        across: (unit, { walk }) => (unit.localName === "blockquote" && !unit.hasAttribute(CALLOUT) ? [{ type: "quote", ...(unit.getAttribute(ALERT) ? { alert: unit.getAttribute(ALERT) } : {}), blocks: walk(unit) }] : undefined), // its paragraphs in a quote
        check: (block, { container }) => container(block) && (block.alert === undefined || ALERT_TYPES.includes(block.alert)),
        build({ block, box, inner, colored }) {
          const quote = box("quote");
          quote.append(...inner(block.blocks));
          if (block.alert) quote.setAttribute(ALERT, block.alert);
          return colored(quote);
        },
      },
      // What goes with a new one besides its blocks (core.mjs nodeOf): an alert's type (file.mjs writes it).
      extras: (element) => (element.getAttribute(ALERT) ? { alert: element.getAttribute(ALERT) } : {}),
      label: t("引用块"), icon: QUOTE_ICON, hint: ">", markdown: [{ match: /^[>＞》][ \u00a0\u3000]$/ }], words: "引用块 引用 引文 yinyong yinwen yyk yy quote blockquote",
      glance: { row: 3, name: "引用块", write: "`<blockquote><p>`", rule: "Text and lists" },
    },
    // GitHub's alert (a local folder's Markdown page of no Obsidian vault: its profile offers it, src/shared/profiles.mjs),
    // made by "/" and 在下方新建 only: a quote marked a note, its paragraph the caret's.
    githubAlert: {
      menu: ["basic", 13.5], fresh: 0.5,
      tag: "blockquote", kind: "quote", box: "quote", leaf: "paragraph",
      create: newAlert,
      label: t("提示块"), icon: ALERT_ICON, words: "提示块 提示 注意 警告 tishi zhuyi jinggao tsk callout alert note tip important warning caution github",
    },
    // Obsidian's callout (a local folder's Markdown page in a vault: its profile offers it, src/shared/profiles.mjs; a Gallery
    // document's quote given one of its types): a quote of its type, its title row and its blocks (above). Made by "/" and
    // 在下方新建 (`create`: a note, its title empty, the kit showing "Note" there, the caret in its paragraph), by a
    // quote's 类型 (page.mjs retypeQuote) and by a paste. Its block menu's 转换为 shows it as 引用块 (`turnsAs`); it turns
    // into what a quote turns into, its title their first paragraph, as a disclosure's does (`content`, `title`).
    obsidianCallout: {
      menu: ["basic", 13.6], fresh: 0.6,
      tag: "blockquote", kind: "quote", box: "mdCallout", container: `blockquote[${CALLOUT}]`, takesAsIs: true, holder: 2.5, turnsAs: "quote",
      // Copied with its type, metadata, fold sign, title and blocks (CALLOUT_CLIPBOARD); its page.mjs `build` makes it again.
      clipboard: CALLOUT_CLIPBOARD,
      // What the save engines need of it (core.mjs nodeOf, sync-state.mjs): its title (a text block of its own) and its
      // blocks, straight in it after its title row (`part`). Written empty too (no title, no blocks: `> [!note]`).
      title: (element) => calloutTitle(element), content: (element) => element, part: `.${CALLOUT_HEAD}`,
      written: () => true,
      // Its type, metadata and fold sign with a new one (file.mjs writes them).
      extras: (element) => calloutOf(element),
      // The "/" menu's and 在下方新建's: a note (page.mjs `build`, through holder), its title empty (the kit shows "Note"
      // there), a paragraph in it, the caret's.
      create({ holder, put, paragraph }) {
        const quote = holder("obsidianCallout");
        const words = paragraph();
        quote.append(words);
        put(quote);
        return words;
      },
      label: t("提示块"), icon: CALLOUT_MENU_ICON, words: "提示块 提示 标注 注意 警告 高亮 tishi biaozhu zhuyi gaoliang tsk callout note tip warning highlight obsidian",
    },
  },
};

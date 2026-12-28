import { CALLOUT_ICON, svg } from "../icons.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { flowRows, labeled, prefixed } from "../read-rows.mjs";
import { ALERT, ALERT_TYPES, CALLOUT, CALLOUT_BUTTON, CALLOUT_FOLD, CALLOUT_FOLDED, CALLOUT_HEAD, CALLOUT_LABEL_AT, CALLOUT_META, CALLOUT_TYPE, calloutBrackets } from "../../../shared/components/markdown.mjs";
import { keyWords } from "../../../shared/view-keys.mjs";

// 引用块: a blockquote, a box of blocks (since stage P2e of the local folders' plan: its paragraphs, and any block a
// list item holds, a list, code, a heading, a quote…, as Notion's quote holds children). Its paragraphs are its
// lines: a paragraph turned into a quote joins the quote right before or after it; an empty quote paragraph leaves the
// quote on Enter, as a paragraph, and so does Backspace at the start of its first (`resettable`, typing/leave.mjs), and
// one turned into body text; one turned into another block the quote holds stays in it (convert.mjs).
// A quote has no type (0.5.2's notes 6.2, the user's: "引用块 只用于引用原文。菜单移除「类型」"): GitHub's alert is the callout's
// (提示块, components/callout/: div.doc-callout[data-callout]), on a Markdown page and a Gallery document alike. A quote
// marked as one (data-md-alert, which a Gallery document's quote could be given before 0.5.2) the kit still draws as GitHub
// does, and source/natural.mjs reads it as the callout of its type.
// Obsidian's callout (`obsidianCallout`: data-md-callout its type, the block menu's 类型 of its 13
// types, page.mjs; an Obsidian vault's, and since 0.5.5 any Markdown file's that has a title, a fold sign or a type GitHub has
// not, its 类型 fifteen there) is a quote of its type in the markup, named 提示块 wherever the reader meets it (its block menu, the
// grid of 转换为, gallery read); never a disclosure's shell; its title row first in it (div.doc-md-callout-title, no block), its label the callout's own words (a text block of
// the quote's, `calloutTitle`), its blocks straight in it after that row, in a box of its own kind (`mdCallout`: what a
// quote holds; its first block is a block of its own, the title row standing above it). One whose file writes a fold sign
// (data-md-fold: `-` folded, `+` open) has the kit's fold button in its title row (runtime/callout.js), which opens and
// closes it on the page alone, never in the file, as Obsidian does; one with none does not fold and has no button.
//
// Where the engines reach it (src/editor/page/ unless named): typing/ (Enter, Backspace; Enter in a callout's title:
// page.mjs `keys`), convert.mjs (joining and splitting quotes, "> "), clipboard/own/ (`clipboard`), commit.mjs, ../source/
// (a callout's title row, which is no unit: units.mjs, blocks.mjs).
// Its look: the kit's styles/flow.css (src/render/kit/), an alert's and a callout's its markdown.css.

// A GitHub alert's type in gallery read's row, as Markdown writes it (" [!WARNING]"; "" for a plain quote).
const alertSaid = (quote) => (quote.getAttribute(ALERT) ? ` [!${quote.getAttribute(ALERT).toUpperCase()}]` : "");

/** A plain quote's icon. */
export const QUOTE_ICON = svg('<path d="M4.75 5v10"/><path d="M8.5 7h8M8.5 10h8M8.5 13h5"/>');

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

// An Obsidian callout that folds: open or not, as its file's sign says (`-` folded) or as the reader left it.
const calloutOpen = (element) => element.getAttribute(CALLOUT_FOLD) !== "-";

export default {
  name: "quote",
  listed: () => t("引用块"),
  // An Obsidian callout's reading state (0.5.2, page/view-state.mjs): folded or opened by its button (the kit's data-md-folded), the
  // reader's over its file's sign; keyed by its type and title.
  reading: [{
    match: `blockquote[${CALLOUT}][${CALLOUT_FOLD}]`,
    says: (element) => `q:${element.getAttribute(CALLOUT)}:${keyWords(element.querySelector(CALLOUT_LABEL_AT) ?? element.querySelector(`:scope > .${CALLOUT_HEAD}`))}`,
    file: (element) => ({ open: calloutOpen(element) }),
    own: (element) => (!element.hasAttribute(CALLOUT_FOLDED) === calloutOpen(element) ? null : { open: !element.hasAttribute(CALLOUT_FOLDED) }),
    apply(element, state) {
      if (typeof state.open !== "boolean" || element.hasAttribute(CALLOUT_FOLDED) === !state.open) return;
      if (globalThis.DocCallouts?.set) globalThis.DocCallouts.set(element, !state.open); // its button says so too
      else element.toggleAttribute(CALLOUT_FOLDED, !state.open);
    },
    attributes: [CALLOUT_FOLDED],
  }],
  // A callout's fold button (the kit's, in its title row) works while the page is edited: it says nothing.
  readOnly: [{ rank: 10, at: `.${CALLOUT_BUTTON}, .${CALLOUT_HEAD}`, says: null }],
  units: {
    quote: { name: t("引用块"), match: [{ rank: 170, tag: "blockquote" }], removedEmpty: true, emptyIsNothing: true,
      // An Obsidian callout's type (its block menu's 类型), which the page writes as any attribute; a GitHub alert's, which a
      // page of before 0.5.2 may still send.
      attributes: { [ALERT]: (value) => ALERT_TYPES.includes(value), [CALLOUT]: (value) => CALLOUT_TYPE.test(value) },
      // An Obsidian callout copied and written out as one (its type's clipboard), any other quote as a quote.
      clipboard: { of: (unit) => (unit.getAttribute?.(CALLOUT) !== null && unit.getAttribute?.(CALLOUT) !== undefined ? CALLOUT_CLIPBOARD : null) },
      // gallery read (../read-rows.mjs): a ── row (a GitHub alert's type as Markdown writes it: 引用块 [!WARNING]; an Obsidian
      // callout's, named 提示块, with its fold sign and title: 提示块 [!tip]- 标题), then its blocks behind "> ".
      read: {
        name: "引用块",
        label: (node) => (node.el.getAttribute(CALLOUT) !== null ? "提示块" : undefined),
        rows: (node, view) => labeled(node, `${node.el.getAttribute(CALLOUT) !== null ? `提示块${calloutSaid(node, view)}` : `引用块${alertSaid(node.el)}`}${view.tools.looks(node.el, { skip: [ALERT, CALLOUT, CALLOUT_META, CALLOUT_FOLD, "data-md-folded"] })}`, prefixed(flowRows(node.children, view), "> ")),
        title: (node, view) => (calloutTitle(node.el) ? view.tools.plain(calloutTitle(node.el)) : undefined),
        words: (node, view) => [calloutTitle(node.el) ? view.tools.words(calloutTitle(node.el)) : "", ...view.flowWords(node.children)],
        data: (node, view) => (node.el.getAttribute(ALERT) ? { alert: node.el.getAttribute(ALERT) }
          : node.el.getAttribute(CALLOUT) !== null ? { title: calloutTitle(node.el) ? view.tools.words(calloutTitle(node.el)) : "", ...calloutOf(node.el) } : null),
      },
      // No color or alignment of its own (a paragraph turned into a quote is joined to it, its color staying the
      // paragraph's): its block menu's 颜色 › and 对齐与缩进 › are its paragraphs' (each given the pick, a list's items),
      // in a Gallery document. Its bar stays gray: a paragraph's color is its own.
      looksHeld: true },
  },
  boxes: {
    quote: { role: "quote", name: t("引用块"), firstLineActs: true, selectAll: { content: true } }, // its first paragraph shows its handle
    // An Obsidian callout's: what a quote holds, its first block one of its own (its title row stands above it, the
    // callout's handle beside that row); under its last block its padding (endIsPadding).
    mdCallout: { role: "quote", name: t("提示块"), endIsPadding: true, selectAll: { content: true } },
  },
  placeholders: { title: t("提示块标题") },
  hosts: {
    // An Obsidian callout's title: its words alone (a text block's formats, no block), empty too (the kit shows its type's
    // name there, data-md-default; the page says 提示块标题 when it is empty but for a line break).
    calloutTitle: { name: t("提示块标题"), opensBefore: true, caps: () => ["empty"], parts: [["quote", "title"]], untitled: true },
  },
  types: {
    quote: {
      turn: 13, menu: ["basic", 13],
      tag: "blockquote", kind: "quote", box: "quote", leaf: "paragraph", wraps: true, resettable: true, container: `blockquote:not([${CALLOUT}])`, holder: 2,
      // Its paragraph turned into another block it holds stays in it (convert.mjs), unless it is its one line (the quote
      // becomes the block, as Notion's quote of no children turns); in a GitHub alert always (its own line is its mark).
      keeps: (quote) => quote.children.length > 1 || quote.hasAttribute(ALERT),
      // Its blocks. One marked as GitHub's alert (data-md-alert, a Gallery document's of before 0.5.2) is the callout of its
      // type now, copied as one (`alert`); a page of then copied it as a quote of that type, which is made a callout here
      // (`build`).
      clipboard: {
        kind: "quote",
        read: (unit) => ({ alert: unit.getAttribute(ALERT) }), // what writes it out: its type (writers.mjs)
        // (An Obsidian callout its own type, its title and blocks: describedCallout.)
        describe(node, helpers) {
          if (node.localName !== "blockquote") return undefined;
          if (node.hasAttribute(CALLOUT)) return describedCallout(node, helpers);
          const blocks = helpers.holding(node);
          const alert = node.getAttribute(ALERT);
          return blocks ? { type: alert && ALERT_TYPES.includes(alert) ? "callout" : "quote", ...(alert ? { alert } : {}), blocks } : null;
        },
        // A selection ending in a callout: the callout, its blocks the selection's in it.
        endsIn: (unit, helpers) => (unit.localName === "blockquote" && unit.hasAttribute(CALLOUT) ? [describedCallout(unit, helpers, helpers.blocksIn([unit]))] : undefined),
        across: (unit, { walk }) => (unit.localName === "blockquote" && !unit.hasAttribute(CALLOUT) ? [{ type: "quote", ...(unit.getAttribute(ALERT) ? { alert: unit.getAttribute(ALERT) } : {}), blocks: walk(unit) }] : undefined), // its paragraphs in a quote
        check: (block, { container }) => container(block) && (block.alert === undefined || ALERT_TYPES.includes(block.alert)),
        build({ block, box, inner, colored, one }) {
          if (ALERT_TYPES.includes(block.alert)) return one({ type: "callout", alert: block.alert, blocks: block.blocks ?? [] });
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
    // Obsidian's callout (a local folder's Markdown page in a vault: its profile offers it, src/shared/profiles.mjs; one of no
    // vault keeps those its file has, `keeps`; a Gallery document's quote given one of its types): a quote of its type, its title row and its blocks (above). Made by "/" and
    // 在下方新建 (`create`: a note, its title empty, the kit showing "Note" there, the caret in its paragraph), by the grid
    // of 转换为 (a quote, a paragraph turned into one: `turn`; in a vault alone, its profile offering it) and by a paste. It
    // is 提示块 there (0.5.2's notes 6.2: a quote has no type); it turns into what a quote turns into, its title their first
    // paragraph, as a disclosure's does (`content`, `title`).
    obsidianCallout: {
      turn: 12.5, placedAs: "callout", menu: ["basic", 13.6], fresh: 0.6,
      tag: "blockquote", kind: "quote", box: "mdCallout", container: `blockquote[${CALLOUT}]`, takesAsIs: true, holder: 2.5,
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
      label: t("提示块"), icon: CALLOUT_ICON, words: "提示块 提示 标注 注意 警告 高亮 tishi biaozhu zhuyi gaoliang tsk callout note tip warning highlight obsidian",
    },
  },
};

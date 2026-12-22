import { CALLOUT_ICON } from "../icons.mjs";
import { CALLOUT } from "../kit.mjs";
import { setApart } from "../set-apart.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { boxed, flowRows } from "../read-rows.mjs";
import { CALLOUT_KIND, calloutKindOf, isCalloutKind } from "../../../shared/components/callout.mjs";

// 提示块: the kit's .doc-callout, a box of blocks that keep their own types set apart on a fill, a
// line at its left (the user's, 2026-11-07: a container as the highlight block is). Of a type (data-callout, 0.5.2's
// notes 6.2: one of GitHub's five, note tip important warning caution, the block menu's 类型 in page.mjs) it is drawn as
// GitHub draws its alert, its type's line, icon and name, no fill and no 颜色 (`uncolored`); of none, Gallery's fill. A
// local folder's Markdown page makes the same element of `> [!WARNING]` and `> [!callout]` (src/formats/markdown/), a
// GitHub alert a Gallery document held as a quote before 0.5.2 (blockquote[data-md-alert]) reads as one (source/natural.mjs).
// It is the
// highlight block's kind of block in every rule but its look: no icon leads it, its line, its square
// corners. One written the old way, words straight in it (every callout before 2026-11-07, and what
// an Agent may still write), holds them as one paragraph: natural HTML makes them one in the file
// the first time the page writes it (source/natural.mjs, a box that holds one), the clipboard reads
// it so (set-apart.mjs).
//
// Where the engines reach it (src/editor/page/ unless named): typing/ (Enter on its empty last
// paragraph: `leaveByEnter`, typing/leave.mjs; Backspace in its one empty block: `removedEmpty`),
// convert.mjs (a block turned into one keeps its type; none inside another), clipboard/own/ (copying
// it, and any block with its class: `clipboard`), handle/ (its first line shows its handle:
// `firstLineActs`). Its look: the kit's styles/callout.css (src/render/kit/); its color a background
// only, the palette's blue when it has none (`colorDefaults`: that blue is the one 颜色 › marks, and
// picking it writes no class).

// Its type's icon: ../icons.mjs CALLOUT_ICON, a vault's Obsidian callout's too (one drawing for 提示块 in every format, the
// user's 2026-12-21).

// The clipboard's hooks of set-apart.mjs, the callout's type with what they describe (`alert`: a name of CALLOUT_KINDS),
// checked, and a callout made again of a description with it (its blocks; holding none, an empty paragraph: holdsOne).
const typed = (hooks) => ({
  ...hooks,
  describe(node, helpers) {
    const block = hooks.describe(node, helpers);
    return block && calloutKindOf(node) ? { ...block, alert: calloutKindOf(node) } : block;
  },
  endsIn(unit, helpers) {
    const blocks = hooks.endsIn(unit, helpers);
    return blocks && calloutKindOf(unit) ? blocks.map((block) => ({ ...block, alert: calloutKindOf(unit) })) : blocks;
  },
  check: (block, context) => hooks.check(block, context) && (block.alert === undefined || isCalloutKind(block.alert)),
  build({ block, box, inner, host, colored }) {
    const callout = box("callout");
    callout.append(...inner(block.blocks ?? []));
    if (!callout.children.length) callout.append(host("paragraph"));
    if (isCalloutKind(block.alert)) callout.setAttribute(CALLOUT_KIND, block.alert);
    return colored(callout);
  },
});

export default {
  name: "callout",
  listed: () => t("提示块"),
  units: {
    callout: {
      name: t("提示块"), match: [{ rank: 130, class: "doc-callout" }],
      boxed: true,
      removedEmpty: true, // Backspace on its one empty block deletes it whole (typing/)
      colors: ["background"], colorDefaults: { background: "blue" },
      uncolored: (element) => calloutKindOf(element) !== null, // one of a type: its type's color, no fill
      // Its type (the block menu's 类型, page.mjs), which the page writes as any attribute.
      attributes: { [CALLOUT_KIND]: isCalloutKind },
      // gallery read (../read-rows.mjs): boxed with its blocks, its type as Markdown writes it (提示块 [!WARNING]); the export's
      // Markdown writes it as GitHub's alert of its type (`> [!WARNING]`), one of none `> [!callout]` (an Obsidian vault's
      // the same words in small letters, `[!callout]` a callout Obsidian draws as a note: src/transfer/convert/documents.mjs
      // counts that), its color none.
      // `quoted`: its blocks' words written as Markdown's under its mark, a quote's (转换为 › Markdown escapes them so and looks
      // for them after: src/transfer/convert/documents.mjs).
      read: {
        name: "提示块",
        rows: (node, view) => boxed(node, `提示块${calloutKindOf(node.el) ? ` [!${calloutKindOf(node.el).toUpperCase()}]` : ""}${view.tools.looks(node.el, { skip: [CALLOUT_KIND] })}`, flowRows(node.children, view)),
        data: (node) => (calloutKindOf(node.el) ? { type: calloutKindOf(node.el) } : null),
        quoted: true,
      },
    },
  },
  boxes: {
    callout: {
      role: "flow", name: t("提示块"),
      leaveByEnter: true, // Enter on its empty last block moves that block out after it (typing/leave.mjs)
      endIsPadding: true, // under its last block is its padding: a click there makes no block (geometry.mjs endOf)
      firstLineActs: true, // its first block shows its handle
      groups: true,
      holdsOne: true, // emptied, it keeps an empty paragraph (core.mjs tidyEmptied)
      selectAll: { content: true },
      classes: [{ rank: 75, class: "doc-callout" }],
    },
  },
  types: {
    callout: {
      turn: 12, menu: ["basic", 11],
      tag: "div", className: "doc-callout", kind: "callout", box: "callout", leaf: "paragraph", container: ".doc-callout",
      takesAsIs: true, holder: 4,
      nests: false, // none inside another (a drop or a file may still nest one)
      joins: false, // a block turned into one is one of its own, never another's
      // Its blocks, one with words straight in it a paragraph of them (set-apart.mjs, the highlight block's rule too), its type
      // (`alert`). Copied as Markdown `> [!WARNING]`, one of no type `> [!callout]` (clipboard/own/writers.mjs `callout`).
      clipboard: { kind: "callout", claims: CALLOUT.match, ...typed(setApart("callout", CALLOUT.match)) },
      // Its type with a new one (file.mjs writes it).
      extras: (element) => (calloutKindOf(element) ? { alert: calloutKindOf(element) } : {}),
      label: t("提示块"), icon: CALLOUT_ICON,
      words: "提示块 提示框 提示 注意 警告 tishi zhuyi jinggao tsk ts callout tip warning notice",
      glance: { row: 12, name: "提示块", write: "`div.doc-callout` holding `<p>` (`data-callout`: note, tip, important, warning, caution)", rule: "Kit blocks" },
    },
  },
};

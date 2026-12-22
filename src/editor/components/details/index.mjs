import { svg } from "../icons.mjs";
import { DETAILS, classOf, stepOf } from "../kit.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { boxed, flowRows } from "../read-rows.mjs";
import { CALLOUT, CALLOUT_FOLD, CALLOUT_META } from "../../../shared/components/markdown.mjs";
import { oldCalloutFields } from "../../../shared/old-callouts.mjs";
import { keyWords } from "../../../shared/view-keys.mjs";
import { allows } from "../../page/profile.mjs";

// 折叠列表: the kit's disclosure (details.doc-details). Its title (the summary's label) is a
// text block that only changes its text; its content region (.doc-details-content) is a box
// that takes what a section takes. A new one is open while edited; saved, it starts closed. Whether
// one is open is the reader's (page/view-state.mjs, kept in this browser), its file's open (an
// Agent's <details open>) where it starts: the page never writes it, and a copy of one carries its
// file's (FILE_OPEN, marked as the page first shows it: `reading.note`), never the reader's.
// page.mjs: a new one, Enter in its title; file.mjs: its markup in report.html.
//
// Where the engines reach it (src/editor/page/ unless named): typing/ (Enter in its title: page.mjs `keys`;
// its empty title's placeholder: `placeholders` below), editor.mjs (a click in its title does not toggle it: page.mjs `click`), convert.mjs
// (a block turned into one, one into plain blocks), core.mjs (its title and blocks in a save: nodeOf,
// an empty title holding the save), clipboard/own/ (copying it: `clipboard`, and `build` in page.mjs), commit.mjs (its content box),
// drag/ (a closed one opens while a block is dragged over its title), ../source/ (finding
// its title: the summary label).
// Its look: the kit's styles/details.css (src/render/kit/). Its title and content region are its
// description's parts, the label among them (required by the description: src/shared/components/details.mjs,
// through ../kit.mjs). An Obsidian callout is none of it: a quote of its type (components/quote/, since 2026-12-17).
export default {
  name: "details",
  listed: () => t("折叠列表"),
  // Its reading state (0.5.2, page/view-state.mjs): open or closed, the reader's over its file's `open` (noted as it first shows,
  // FILE_OPEN: the browser's open is the reader's from then on); keyed by its title.
  reading: [{
    match: "details.doc-details",
    says: (element) => `d:${keyWords(element.querySelector(":scope > summary"))}`,
    note: (element) => element.toggleAttribute(FILE_OPEN, element.open),
    file: (element) => ({ open: element.hasAttribute(FILE_OPEN) }),
    own: (element) => (element.open === element.hasAttribute(FILE_OPEN) ? null : { open: element.open }),
    apply(element, state) {
      if (typeof state.open === "boolean") element.open = state.open;
    },
    toggles: true,
  }],
  units: {
    // Its color (颜色 in the block menu): a background in place of its own, or
    // its title's and its blocks' text.
    details: {
      name: t("折叠列表"), match: [{ rank: 140, tag: "details" }], boxed: true, removedEmpty: true, colors: ["background"],
      // gallery read (../read-rows.mjs): boxed, its title on its first row (open or not in its {…}), its blocks in it.
      read: {
        name: "折叠列表",
        rows(node, view) {
          const title = detailsTitle(node.el);
          return boxed(node, `折叠列表：${(title && view.tools.own(title)) || "（没有标题）"}${view.tools.looks(node.el)}`, flowRows(node.children, view));
        },
        title: (node, view) => view.tools.plain(detailsTitle(node.el)),
        words: (node, view) => [detailsTitle(node.el) ? view.tools.words(detailsTitle(node.el)) : "", ...view.flowWords(node.children)],
        data: (node, view) => ({ title: detailsTitle(node.el) ? view.tools.words(detailsTitle(node.el)) : "", open: node.el.hasAttribute("open") }),
      },
    },
  },
  boxes: {
    // Its content always holds a block (holdsOne): emptied, it keeps an empty paragraph to write in.
    // Under its last block is its padding: a click there makes no block (endIsPadding).
    details: { role: "flow", name: t("折叠列表"), groups: true, holdsOne: true, endIsPadding: true, emptyIsNothing: true, selectAll: { content: true }, classes: [{ rank: 30, class: classOf(stepOf(DETAILS.content)) }], find: (unit) => detailsContent(unit) },
  },
  placeholders: { label: t("折叠列表标题") },
  hosts: {
    // Plain words on a page whose profile has no marks in it (a Markdown page's: its <summary>, 0.5.2's notes 6.5).
    label: { name: t("折叠块标题"), opensBefore: true, caps: () => (allows("detailsTitleMarks") ? ["empty"] : ["empty", "plain"]), plainWithout: "detailsTitleMarks", parts: [["details", "label"]], untitled: true }, // empty, the kit shows nothing but its arrow; the page says 折叠列表标题 whenever it is empty (`untitled`)
  },
  types: {
    details: { // its box is the content region
      turn: 10, menu: ["basic", 10],
      tag: "details", className: "doc-details", kind: "details", box: "details", container: "details.doc-details",
      takesAsIs: true, holder: 1,
      // Copied with its title and its blocks. Its page.mjs makes it again.
      clipboard: {
        kind: "disclosure",
        read: (unit) => ({ title: detailsTitle(unit), content: detailsContent(unit), open: unit.hasAttribute("open") }),
        describe(node, { holding, serializeInner }) {
          if (!node.matches("details.doc-details")) return undefined;
          const title = detailsTitle(node);
          const blocks = holding(detailsContent(node));
          return title && blocks ? { type: "details", html: serializeInner(title), blocks, ...(node.hasAttribute(FILE_OPEN) ? { open: true } : {}) } : null;
        },
        endsIn(unit, { blocksIn, serializeInner }) {
          const title = detailsTitle(unit);
          return title ? [{ type: "details", html: serializeInner(title), blocks: blocksIn([detailsContent(unit)].filter(Boolean)) }] : undefined;
        },
        // (An Obsidian callout a page of before 2026-12-17 copied as a disclosure marked with its type: its type, metadata and
        // fold sign as a callout's are checked, page.mjs `build` making it the callout it is.)
        check: (block, { container, string }) => container(block) && string(block.html) && (block.callout === undefined || oldCalloutFields(block)) && (block.open === undefined || block.open === true),
        text: (block, lines) => [block.html, ...lines(block.blocks)],
      },
      // What the save engines need of it (core.mjs nodeOf, sync-state.mjs): its title (a text block
      // of its own) and its content region; the summary is part of it. Written empty too (no title,
      // no blocks: an empty one stays).
      title: (element) => detailsTitle(element), content: (element) => detailsContent(element), part: "summary",
      written: () => true,
      // A disclosure marked with an Obsidian type, made by a page of before 2026-12-17 (its DOM taken up from a crash buffer): the
      // callout it is, its type, metadata and fold sign with it (file.mjs writes it as one). A copy of one its file has open: open.
      extras: (element) => ({ ...oldCalloutOf(element), ...(element.hasAttribute(FILE_OPEN) ? { open: true } : {}) }),
      label: t("折叠列表"),
      icon: svg('<path d="M3.75 4.25 6.75 6l-3 1.75z" fill="currentColor" stroke="none"/><path d="M3.75 12.25l3 1.75-3 1.75z" fill="currentColor" stroke="none"/><path d="M8.75 6h7.75M8.75 14h7.75"/>'),
      words: "折叠列表 折叠块 折叠 展开 zhedie zhankai zdlb zd toggle details disclosure",
      glance: { row: 6, name: "折叠列表", write: "`<details><summary>`, never the kit's classes on it", after: "`details.doc-details`", rule: "Text and lists" },
    },
  },
};

// The type, metadata and fold sign of a disclosure marked with an Obsidian type (as components/quote/ reads a callout's).
const oldCalloutOf = (element) => {
  const [callout, meta, fold] = [CALLOUT, CALLOUT_META, CALLOUT_FOLD].map((name) => element.getAttribute(name));
  return callout !== null ? { callout, ...(meta !== null ? { meta } : {}), ...(fold === "-" || fold === "+" ? { fold } : {}) } : {};
};

/** On a disclosure whose file has it open (the page's mark: `reading.note` above, and a copy of one, page.mjs build). */
export const FILE_OPEN = "data-ge-file-open";

/** A disclosure's title and content region. */
export const detailsTitle = (details) => details.querySelector(DETAILS.label);
export const detailsContent = (details) => details.querySelector(DETAILS.content);

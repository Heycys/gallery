import { SECTION_ICON } from "../icons.mjs";
import { HIGHLIGHT } from "../kit.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { boxed, fenced, flowRows, plainRow } from "../read-rows.mjs";
// 分区: section.doc-section, a container of ordinary blocks (its title is whatever heading it
// holds, a line above it an <hr> at its top) that stands in the page or a Sheet panel only. It is
// a chapter: optional, made and dissolved only by explicit commands, never derived from headings.
// page.mjs: a new section, 组成新分区, 解散分区.
//
// Where the engines reach it (src/editor/page/ unless named): handle/ (its bar along its right side),
// block-menu/ (the menu rows: page.mjs `sectionOps`), drag/drop.mjs (a drop goes by its
// edges), clipboard/own/ (copying sections: `clipboard`), commit.mjs (one made again by undo), ../source/ (a new one
// set apart like the chapters around it: separator).
// Its look: none of its own, its blocks are a flow's (the kit's styles/flow.css, src/render/kit/).
// A section of the page, not a <section> that is a block of another kind (a Sheet area, one with a
// highlight block's class).
const isSection = (node) => node.localName === "section" && node.getAttribute("data-ge-box-kind") === "section" && !node.matches(HIGHLIGHT.match);
// How gallery read writes one: its blocks; one that is no box of blocks (a <section> of a class of its own, source/units.mjs:
// GitHub's and pandoc's footnotes, <section data-footnotes class="footnotes">) its words and its HTML as the file has it, as a
// whole block's (widget/index.mjs), never an empty box.
function readSection(node, view) {
  const title = `分区${view.tools.looks(node.el)}`;
  if (node.children.length || !node.el.children.length) return boxed(node, title, flowRows(node.children, view));
  const said = view.tools.wordsIn(node.el);
  const lines = view.tools.source(node.el) ?? [node.el.outerHTML];
  return boxed(node, `${title} · 里面不是块`, [...(said.length ? [plainRow(`文字：${said.join(" · ")}`)] : []), plainRow(`HTML（${lines.length} 行，文件里的原样）：`), ...fenced("html", lines)]);
}

export default {
  name: "section",
  listed: () => t("分区"), hideable: false,
  units: {
    section: { name: t("分区"), icon: SECTION_ICON, match: [{ rank: 40, tag: "section" }], chapter: true, fixed: true, handle: "bar", read: { name: "分区", rows: readSection } },
  },
  boxes: {
    section: { role: "flow", name: t("分区"), groups: true },
  },
  types: {
    section: {
      tag: "section", className: "doc-section", kind: "section", box: "section",
      clipboard: {
        kind: "flatten", html: "section",
        describe(node, { isHost, holding }) {
          if (!isSection(node) || isHost(node)) return undefined;
          const blocks = holding(node);
          return blocks ? { type: "section", blocks } : null;
        },
        endsIn: (unit, { blocksIn, boxesOf }) => (isSection(unit) ? [{ type: "section", blocks: blocksIn(boxesOf(unit)) }] : undefined),
        check: (block, { container }) => container(block),
      },
    },
  },
};

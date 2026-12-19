import { svg } from "../icons.mjs";
import { FOOTNOTE, FOOTNOTE_BOX, FOOTNOTES } from "../../../shared/components/footnote.mjs";
import { t } from "../../../shared/i18n/index.mjs";
import { boxed, flowRows } from "../read-rows.mjs";
import { footnotesIn } from "../../../shared/footnote-numbers.mjs";

// 脚注 (docs/folders.md "The page", "Writing back"; the user's 2026-12-06: 角标按引用顺序编号，光标停留会显示，点击会滑动
// 跳转，脚注统一放到文档的最后，能新建、能编辑): a local folder's Markdown footnotes, as the view writes them, and a Gallery
// document's, a block of the kit's of the same markup (src/shared/components/footnote.mjs; docs/editor.md "Footnotes",
// the user's 2026-12-14: 脚注注册为一个内置的组件块), the area the page's last block before its detail cards.
//
//   <section class="doc-md-footnotes">                         the area at the page's end (unit "mdFootnotes", a box
//     <div class="doc-md-footnote" data-md-footnote="1">       of kind "mdFootnotes" that takes footnotes alone): no
//       <p>its words</p><p>more</p>                            handle, no block of its own, never selected; each
//     </div>                                                   footnote a box of blocks (unit "mdFootnote", a box of
//   </section>                                                 kind "mdFootnote"), its first block always a paragraph
//                                                              (its first line, after `[^label]: ` in the file)
//
// A footnote stands in the area alone (fixed: no flow takes one, the area nothing else), as a flowchart's node in its
// flowchart: its first block shows its handle (firstLineActs), emptied it holds an empty paragraph (holdsOne), and
// Backspace in that one empty paragraph deletes it whole (removedEmpty), the references to it with it in the same step
// (page.mjs). One made on the page is written at once, empty (`writtenEmpty`: the reference made with it needs it in
// the file). Its number, "没有被引用" and ↩ are the page's script's (page.mjs), the file holding its label alone; where no
// script of the editor's runs (an export, a PDF, a page read only) the server's (src/render/footnotes.mjs).
//
// page.mjs: the numbers, the reference's card under the pointer, a click on a reference going to its footnote and ↩
// and Esc back, a new footnote ("/" 脚注, Ctrl+Alt+F), a reference and a footnote deleted together, the keys in a
// footnote. file.mjs: a footnote and the area made on the page, as the view writes them. The writer
// (src/formats/markdown/put.mjs) puts each footnote where the file has it, the area's order never a move.

// What finds 脚注 in the "/" menu (slash-menu/ matchScore), the type's and the Markdown page's row's (page.mjs): its
// names, their pinyin and its initials, English (the user's 2026-12-13: 脚注的/字母，用jz等无法识别; the pinyin was
// written backwards, zhujiao).
export const SEARCH = { words: "脚注 注释 尾注 jiaozhu zhushi weizhu jz zs wz footnote note" };

export const NOTE_ICON = svg('<path d="M5 4.75h10M5 8.25h10M5 11.75h6"/><path d="M13.5 13.25v-2.5l1.75-.75"/><path d="M12.75 16.25h2.75"/>');

/** The footnote a text block is in (a footnote's box, at any depth: a list in it holds items of its own), or null. */
export const footnoteAround = (node) => (node?.nodeType === 1 ? node : node?.parentElement)?.closest?.(`.${FOOTNOTE_BOX}`) ?? null;
/** The footnotes' area of a page (its root, a document), or null. */
export const areaOf = (root) => root?.querySelector?.(`main section.${FOOTNOTES}`) ?? null;
/** A footnote's identifier, or null for no footnote. */
export const footnoteId = (element) => element?.getAttribute?.(FOOTNOTE) ?? null;
/** Whether an element is a footnote's reference (the view's atom, or one the page made: its chip). */
export const isReference = (node) => node?.nodeType === 1 && node.matches('.doc-md-atom[data-md-kind="footnote"][data-md-fn]');
/** A reference's footnote's identifier. */
export const referenceId = (node) => node.getAttribute("data-md-fn");

export { FOOTNOTE, FOOTNOTE_BOX, FOOTNOTES };

// What gallery read says after a footnote's label: the number the page shows it by (src/shared/footnote-numbers.mjs, the
// page's rule), or that no one refers to it.
// (The numbers worked out once a page: gallery read reads a page once, and writes each of its footnotes.)
const readNumbers = new WeakMap();
function readNumber(note) {
  const main = note?.ownerDocument?.querySelector?.("main");
  if (!main) return "";
  if (!readNumbers.has(main)) readNumbers.set(main, footnotesIn(main).numbers);
  const number = readNumbers.get(main).get(footnoteId(note));
  return number ? `，显示为 ${number}` : "，没有被引用";
}

/** A new footnote's label: the next whole number no footnote of the page has (`taken`: the identifiers it has). */
export function nextLabel(taken) {
  let n = 1;
  while (taken.has(String(n))) n++;
  return String(n);
}

/**
 * A reference's markup as the view writes one of `[^label]` (src/formats/markdown/render.mjs), `hash` the first 8 hex
 * digits of the SHA-256 of that source (its data-md), which the page works out (crypto.subtle) before it makes one.
 */
export const referenceMarkup = (label, hash) => `<span class="doc-md-atom" data-md-kind="footnote" data-md="${hash}" data-md-fn="${label}"><sup>${label}</sup></span>`;
// What a commit may write anew though the file has none such (registry.mjs `atoms`, source/checks.mjs): a reference
// of a label of no space, bracket, caret or backslash, as the page makes one (its hash, data-md) or as the skill has an Agent
// write one (none: an Agent's reference deleted with its footnote and put back by Ctrl+Z is no more in the file, and is
// written back as it was); the Markdown writer checks that it reads back (words.mjs: [^label], its hash among it or not).
const REFERENCE = /^<span class="doc-md-atom" data-md-kind="footnote"(?: data-md="[0-9a-f]{8}")? data-md-fn="([^"<>&\s\]\\^[]{1,64})"><sup>\1<\/sup><\/span>$/u;
/** Whether the page may make a reference of `label` (one a commit writes anew: REFERENCE), as a paste makes one again (page.mjs pasteNotes). */
export const referable = (label) => typeof label === "string" && REFERENCE.test(referenceMarkup(label, "00000000"));

export default {
  name: "footnote",
  atoms: [REFERENCE],
  units: {
    // The area: in the page alone (a chapter, fixed: no flow takes it), no handle, no block of its own, never selected,
    // no block made below it, and the page's last block for good (`last`, the user's 2026-12-13: 脚注后面就不应该支持还能
    // 新建什么块了): a click below it makes no paragraph, a drop past it lands before it.
    mdFootnotes: {
      name: t("脚注区"), match: [{ rank: 38, tag: "section", class: FOOTNOTES }], chapter: true, fixed: true, handle: "none", block: false, selectable: false, below: false, last: true,
      clipboard: { kind: "footnotes" }, // written out (a Markdown export, 复制页面内容, gallery read): its footnotes' definitions
      read: { name: "脚注区", rows: (node, view) => boxed(node, "脚注", flowRows(node.children, view)) },
    },
    // A footnote: in the area alone; Backspace in its one empty paragraph deletes it (and its references: page.mjs);
    // its menu makes no block below it; one made on the page is written empty.
    mdFootnote: {
      name: t("脚注"), icon: NOTE_ICON, match: [{ rank: 39, class: FOOTNOTE_BOX }], fixed: true, removedEmpty: true, below: false, writtenEmpty: true,
      clipboard: { kind: "footnote", read: footnoteId }, // written out: `[^label]: ` and its blocks (writers.mjs)
      // Its label as its references read (read-view.mjs: [^label]), and the number the page shows it by (or that no one refers to it).
      read: { name: "脚注", rows: (node, view) => boxed(node, `脚注 [^${footnoteId(node.el) ?? ""}]${readNumber(node.el)}`, flowRows(node.children, view)) },
    },
  },
  boxes: {
    mdFootnotes: { role: "notes", name: t("脚注区"), selectAll: { content: t("全部脚注") }, classes: [{ rank: 76, class: FOOTNOTES }] },
    // A footnote: its first block shows its handle, an empty paragraph put back in it once emptied, that first block
    // always a paragraph (its words on the label's line).
    mdFootnote: { role: "flow", name: t("脚注"), groups: true, firstLineActs: true, holdsOne: true, firstBlock: "paragraph", firstSays: t("脚注内容"), selectAll: { content: true }, classes: [{ rank: 77, class: FOOTNOTE_BOX }] },
  },
  types: {
    // Made by page.mjs alone (no menu row of their own: "/" 脚注 is the page object's row of the "/" menu, `inline`; the
    // format bar's 更多 has 脚注 on a Gallery document, `fromSelection`, a reference after the selected words): a
    // footnote with its identifier (`label`), the area around the first one; no copy describes either (the units go
    // by their words: tests/unit/clipboard-kinds.mjs NOT_COPIED_TYPES).
    mdFootnote: {
      tag: "div", className: FOOTNOTE_BOX, kind: "mdFootnote", box: "mdFootnote", leaf: "paragraph", container: `.${FOOTNOTE_BOX}`,
      nests: false, joins: false,
      written: () => true, // empty too (`writtenEmpty`)
      extras: (element) => ({ label: element.getAttribute(FOOTNOTE) ?? "" }),
      label: t("脚注"), icon: NOTE_ICON, ...SEARCH,
      fromSelection: { label: t("脚注"), icon: NOTE_ICON, keys: "mod+alt+f", rank: 1 },
      glance: { row: 16.5, name: "脚注", write: "`<span class=\"doc-md-atom\" data-md-kind=\"footnote\" data-md-fn=\"1\"><sup>1</sup></span>` after the words; `div.doc-md-footnote[data-md-footnote=\"1\"]` in `section.doc-md-footnotes`", rule: "Kit blocks" },
    },
    mdFootnotes: {
      tag: "section", className: FOOTNOTES, kind: "mdFootnotes", box: "mdFootnotes", container: `section.${FOOTNOTES}`,
      nests: false, joins: false,
      label: t("脚注区"), icon: NOTE_ICON, words: "脚注 footnotes",
    },
  },
};

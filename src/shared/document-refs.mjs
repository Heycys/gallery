import { rulesOf } from "./resource-rules.mjs";

// What a reference of the document being worked on may name, by its place's rule (src/core/resources.mjs resourceRule,
// the rules themselves shared/resource-rules.mjs): what the
// editor's components (image, file, bookmark, embed, a table's cell pictures), the commit's checks (editor/source/blocks.mjs
// cellPictureProblem, the components' file.mjs) and the page's tools (editor/page/: clipboard/carry.mjs, table/pictures.mjs, links/,
// assets-live.mjs) ask of a reference, never the old layout's assets/ test of their own. One document's at a time:
//   refs().name                   "assets" (the old layout's: a file right in assets/, of a flat name, exactly as before
//                                 the resolver) or "relative" (a local folder's document: a path from its folder,
//                                 ../figures/x.png, in the folder's root)
//   refs().file(value, purpose)   whether it names a file the rule takes for `purpose` (picture, icon, file, embed, link,
//                                 any: src/core/resources.mjs PURPOSES); on the server its root held too (the place's
//                                 resolver), on the page by its text alone (the server resolves again: a media route,
//                                 a commit's check)
//   refs().reference(value)       the file it names wherever it stands (its query and fragment dropped), or null
//   refs().mention(href, target)  whether a page block may hold address `href` and data-doc-target `target` (null: none):
//                                 the old layout's ../<slug>/doc.html, a folder's path to a document with its Native ID
//                                 (shared/resource-rules.mjs mentionTakes, 3e)
// The old layout's until told otherwise: the page once (editor/page/editor.mjs setRefs, its edit map's `rule`, which the
// server took of the document's place: editor/service.mjs preview), the server around each synchronous step it takes
// of one document (editor/service.mjs withRefs: the format's `refsOf(slug)`, src/core/resources.mjs placeRefs), so that
// a workspace's document (the old layout) is checked value for value as before and a folder's by its own rule.

/** The tests of rule `name` by a reference's text alone (shared/resource-rules.mjs rulesOf: the old layout's for none). */
export function ruleRefs(name) {
  const rule = rulesOf(name);
  return Object.freeze({ name: rule.name, file: (value, purpose = "any") => rule.file(value, purpose), reference: (value) => rule.reference(value), mention: (href, target = null) => rule.mention(href, target) });
}

const OLD = ruleRefs("assets");
let current = OLD;

/**
 * A Markdown document's tests (052-md-table-cells; the format's `refsOf`, editor/formats.mjs markdownFormat): the old layout's
 * for everything (its pictures, files, links and page blocks checked as before: a Markdown page's own picture test is its
 * format's `pictures`), but a picture amid a table cell's words (`cellPicture`, source/blocks.mjs cellPictureProblem, the
 * page's components/table/ and page/table/pictures.mjs), which is any picture its .md names by a path from its folder, as
 * GitHub and Obsidian read `![alt](src)` there: the relative rule's, by its text alone (../figures/x.png; the folder's media
 * route holds it to the folder's root when it serves it, as it does an image block's). The same object always (`byText`: its
 * tests are its text's alone, so that a scan made under them is kept across requests, editor/service.mjs keepScanOf, as one
 * made under none was before), its page told so by name (`told`: its edit map's `rule`, toldRefs).
 */
// So are a file block's file and an embed's (052-md-links, 0.5.2's notes 6.5: `[报告.pdf](附件/报告.pdf)<!-- gallery:file -->`, an HTML or PDF
// file's `<!-- gallery:embed -->`), by the relative rule's text (its hidden parts and secrets refused, an embed's an HTML or PDF file:
// resource-rules.mjs partsRefusal, TAKES) and no character an attribute written as the components write it would break on (`"`,
// `<`, `>`); and a page block's address (`[页面](其他.md)<!-- gallery:mention -->`), the relative rule's (mentionTakes: a web
// page, `#block`, a document by a path from the folder; its Native ID, where the page gives one, taken but never written: a
// Markdown file keeps none, src/shared/degrade.mjs degradeInline).
const RELATIVE = rulesOf("relative");
const CARDS = new Set(["file", "embed"]);
export const MARKDOWN_REFS = Object.freeze({
  ...OLD, told: "markdown", byText: true, cellPicture: (value) => RELATIVE.file(value, "picture"),
  file: (value, purpose = "any") => (CARDS.has(purpose) ? typeof value === "string" && !/["<>]/.test(value) && RELATIVE.file(value, purpose) : OLD.file(value, purpose)),
  mention: (href, target = null) => RELATIVE.mention(href, target),
});

/** The tests a page is told by name (its edit map's `rule`): a Markdown document's (MARKDOWN_REFS), else a rule's (ruleRefs). */
export const toldRefs = (name) => (name === MARKDOWN_REFS.told ? MARKDOWN_REFS : ruleRefs(name));

/** Whether a cell's picture may name `value` by the tests of now: `cellPicture` where they have one, else a picture file of theirs. */
export const cellPictureFile = (value) => (current.cellPicture ? current.cellPicture(value) : current.file(value, "picture"));

/** The tests of the document being worked on (the old layout's unless setRefs or withRefs said otherwise). */
export const refs = () => current;

/** The page's document's tests from now on (`tests`: ruleRefs' shape; none, the old layout's). */
export function setRefs(tests) {
  current = tests ?? OLD;
}

/**
 * `run()` with `tests` the document's (none: the old layout's), the ones before put back after: around a synchronous step
 * alone (nothing awaited in it: another document's step could run meanwhile).
 */
export function withRefs(tests, run) {
  const before = current;
  current = tests ?? OLD;
  try {
    return run();
  } finally {
    current = before;
  }
}

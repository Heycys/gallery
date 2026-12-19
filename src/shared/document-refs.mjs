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

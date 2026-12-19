import { HEAD_READ_MOST, headCut } from "../../shared/guarded-parse.mjs";
import { identityParts } from "./identity.mjs";

// What an old Gallery document is (0.4.3's layout and before; docs/folders.md "Old Gallery documents"): the one rule every
// part of Gallery tells one by (MF-16d), so that none of them says "an old document, migrate it" of what another then finds
// nothing in to migrate. Pure: the names of the folder and the first bytes of its .html are the caller's to read
// (src/server/legacy-source.mjs reads them, kept by each file's time and size: the folder scan, the commands, the migration,
// the default folder), never read here.
//
// An old document is a folder holding a pair of names, doc.html and doc.json (report.html and report.json: one made before
// 0.1), whose .html reads as one: a real <head>, a real <main> of class doc-page (report-page, the format's name before
// 2026-10-26, which the migration reads through newNames: src/migrations/convert.mjs convertDocument, whose rule this is), and
// no gallery:format declared in its head (a Gallery document named so, a migrated one titled "report", is none). A pair whose
// .html reads as none is a plain page and a data file of its name beside it (a dashboard's report.html and its report.json: a
// common thing); a doc.html or report.html alone is a plain page, named so or not. Two places go by another rule:
//   - the root of a folder added to the sidebar (`root`): never an old document, whatever it holds (a pair there is a plain
//     page and a data file: only a folder below a root is one document of the sidebar's);
//   - an old workspace (`workspace`: the folder above holds Gallery's gallery.json): its own folders are its documents as the
//     old runtime listed them, a doc.html or report.html alone too, by its names (its .html read for a declaration alone: a
//     Gallery document there is none; what it holds besides is the migration's to judge, which says so of one it cannot take).

/** The old Gallery document's pairs of names: its source, and the metadata beside it. */
export const LEGACY_PAIRS = Object.freeze([["doc.html", "doc.json"], ["report.html", "report.json"]].map(Object.freeze));
/** The names of a pair, any of which changing may make a folder one, or no longer one. */
export const LEGACY_NAMES = new Set(LEGACY_PAIRS.flat());
/**
 * How much of an .html of a pair is read first for what it is (an old document's <main> stands in its first few KB: its head is
 * short), and read on (legacyMarks' `more`) only where that part says nothing yet: its head not closed in it, or no <main> read
 * after its head (MF-16d's review: an old document whose head holds an embedded font or picture, its <main> past 64 KB).
 */
export const LEGACY_HEAD_BYTES = 64 * 1024;
/**
 * How much of an .html of a pair is read at most for what it is: what identityParts reads of a text (HEAD_READ_MOST characters,
 * three bytes each at most: src/server/html-detect.mjs detectHtml's bound), so that the one rule reads as far as the migration's
 * convertDocument does, and what it takes is told an old document (and the other way round).
 */
export const LEGACY_READ_MOST = 3 * HEAD_READ_MOST;

// The name of `names` (as the folder writes them) that is `wanted`, in any case, or null.
const named = (names, wanted) => names.find((name) => String(name).toLowerCase() === wanted) ?? null;

/**
 * The pair of names among `names` (what a folder holds, as written) by its names alone: { html, json (null: none), both
 * (doc.html and report.html both: report.html left as the user's), old (report.*) }, or null. `alone`: an .html with no .json
 * beside it counts (an old workspace's rule). A candidate, never an answer: legacySource says whether it is one.
 */
export function legacyCandidate(names, { alone = false } = {}) {
  const list = [...(names ?? [])];
  for (const [html, json] of LEGACY_PAIRS) {
    const h = named(list, html);
    const j = named(list, json);
    if (h && (j || alone)) return { html: h, json: j, both: html === "doc.html" && Boolean(named(list, "report.html")), old: html === "report.html" };
  }
  return null;
}

/**
 * What the first bytes of an .html (`text`: its first LEGACY_HEAD_BYTES as UTF-8, more of it, or the whole) say of it:
 * { declared (its head declares gallery:format: a Gallery document, an export), marked (a real <head> and a real <main> of
 * class doc-page or report-page: an old document's structure, as the migration reads one) }. `part`: the text is a part of the
 * file, more of it there; then `more` too: whether more of it may say otherwise (neither declared nor marked, and its head not
 * closed in the part, or closed and no real <main> after it read: the caller reads on, to LEGACY_READ_MOST at most). A part
 * that declares or marks says what the whole does, its head closed within HEAD_READ_MOST (identityParts reads a head and a
 * first <main> as a browser would, the text after them never looked at).
 */
export function legacyMarks(text, { part = false } = {}) {
  const source = String(text ?? "");
  // Parsed only where its words could say either (a plain page beside its data, most pairs, holds neither: no parse).
  const parts = /gallery:format/i.test(source) || /\b(?:doc|report)-page\b/.test(source) ? identityParts(source) : null;
  const declared = parts ? parts.metas.some((meta) => meta.name === "gallery:format") : false;
  const classes = parts?.head ? parts.main?.classes ?? [] : [];
  const marks = { declared, marked: classes.includes("doc-page") || classes.includes("report-page") };
  return part ? { ...marks, more: !marks.declared && !marks.marked && unread(source, parts) } : marks;
}

// Whether more of a file than its part `source` (neither declared nor marked: `parts` its identityParts, or null where none of
// the words that could say either stand in it) may make it an old document: its head not closed in the part (an embedded
// font's <style>: its declaration or its <main> may come after); or closed, a <head> written (none, none in the whole either:
// the migration could not take it), and no real <main> read after it (none of its start tags in the part, or one cut by its
// end, or only ones in a script, a comment, a template, an <svg>…). Not parsed (none of the words): a <main> start tag after
// the head in the part is taken for its first main, of no class of an old document's (one held in a script…, with a real one
// of class doc-page past the part and none of the words in it, is never read on for: no old document holds that).
function unread(source, parts) {
  const cut = headCut(source);
  if (cut >= source.length) return true;
  if (parts) return Boolean(parts.head) && !parts.main;
  if (!/<head[\s>]/i.test(source.slice(0, cut))) return false;
  const tags = /<main\b[^>]*>/gi;
  tags.lastIndex = cut;
  return !tags.test(source);
}

/**
 * Whether a document whose path from its folder's root is `relativePath` (a DocumentPlace's: "/" between its parts) stands right
 * at that root, where an old document never is (legacySource's `root`): what the ResourceResolver asks of a place before its old
 * rule (src/core/resources.mjs resourceRule: the place itself is all it is given, the disk none of its business), so that a
 * root's doc.html or report.html, a Gallery document, a plain page, goes by the folder's rule as every other file of the root.
 * False where no path is given (a place of an old document is made by what told it one: the folder runtime's of a record of
 * gallery-legacy, its folder below the root; Gallery's own stand-ins and scratch folders, laid out so).
 */
export const atFolderRoot = (relativePath) => typeof relativePath === "string" && relativePath !== "" && !relativePath.includes("/");

/**
 * The one rule (above): the name of the source (as the folder writes it) of the old document a folder holding `names` is, or
 * null. `marks(html)`: what that .html's first bytes say (legacyMarks' { declared, marked }), asked only of a candidate, or null
 * where it was not read (gone, not readable, a cloud drive's file not on this computer: then none, until it is read).
 * `workspace`: the folder is one of an old workspace's (the old runtime's rule); `root`: it is the root of a folder added to
 * the sidebar (never one).
 */
export function legacySource({ names, marks, workspace = false, root = false }) {
  if (root && !workspace) return null;
  const candidate = legacyCandidate(names, { alone: workspace });
  if (!candidate) return null;
  const said = marks(candidate.html);
  if (workspace) return said?.declared ? null : candidate.html;
  return said && said.marked && !said.declared ? candidate.html : null;
}

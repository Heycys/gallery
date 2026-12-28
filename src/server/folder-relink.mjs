import path from "node:path";
import { parse as parseHtml } from "parse5";
import { isScalar, isSeq, parseDocument, visit } from "yaml";
import { referenceHref } from "../core/documents/references.mjs";
import { referencesIn } from "../formats/markdown/bounded.mjs";
import { cropLineMoved, pictureLineMoved } from "../formats/markdown/table-looks.mjs";
import { escapeAttribute } from "../shared/escape.mjs";
import { srcsetCandidates } from "../shared/srcset.mjs";
import { wikiLabel, wikiParts } from "../shared/wikilinks.mjs";
import { inVault, linkTarget, wikiTarget } from "./folder-links.mjs";
import { decodeEntities, escapesRead, unescaped } from "./mentions.mjs";
export { mentionsOf, saysName } from "./mentions.mjs";

// A local folder's links rewritten as files move (docs/folders.md "Renaming and moving"; 2.8 and 2.9 of the plan): when a
// document or a folder is renamed (stage P4b) or moved by a drag (stage P6), the links of the folder's Markdown files that
// name it, and the relative links of a moved document itself, are worked out again from where each file stands after the
// move. Pure: the caller reads the files, says which paths move and writes what this says (the edit service's write, its
// history kept).
//
//   movesOf([{ from, to }])                 a function relative path → its path after the move (null: it does not move):
//                                           a path that is one of them, or one in a folder that is (`from` a folder's path)
//   relinkMarkdown(file, { from, to, moved, dialect, docsBefore, docsAfter, exists })
//                                           the file's text with each reference to a path that moves (or each relative one,
//                                           when the file itself moves from `from` to `to`) written for where it leads now:
//                                           { text, changes: [{ start, end, before, after }] } (offsets of `file`, its BOM
//                                           counted); a reference that still leads where it should is left as it is
//   referencesTo(file, { from, dialect, docs, exists, beyond, named, html })
//                                           the references of the file to paths of the folder: [{ kind, start, end, written,
//                                           target, … }] (`start`, `end`: the part a rewrite replaces); `html`: its pieces of
//                                           HTML too ({ kind: "html", start, end, source }, read by relinkHtml)
//   mentionsOf(names), saysName(text, { html })   whether a document's text may name a file at all, however its writer escaped the
//                                           name: what is asked before a file is parsed (./mentions.mjs)
//   beyondRoots(root, roots)                what `beyond` the three take for a folder at `root` (3e): whether a path out of it
//                                           (its leading ".."s kept) leads into one of the other registered folders `roots`
//   relinkAcross(file, { format, was, now, moved, roots, read, write, only, html })
//                                           a file's links written for a move across registered folders (052-across-links):
//                                           every path worked out from absolute paths, a link into another folder a relative
//                                           path from where the file stands ("../乙库/计划.md"); what cannot be written so
//                                           counted (`left`), never written
//
// A relative link of a document that moves, to a path out of its folder that leads into another registered folder (`beyond`:
// a page block to a document there, a link to its Markdown, 3e of the unify plan), is written for where it leads from the new
// place too (3e's review: they broke as the document moved); one out of every registered folder is left as written.
//
// What a reference is (check.mjs referencesOf, on the format's own parse): a Markdown link or picture written inline
// (`[a](b.md)`, `![](assets/a.png)`), a reference's definition (`[x]: b.md`), and in a folder with Obsidian's dialect a
// wikilink or embed (`[[b]]`, `[[b#标题|别名]]`, `![[图.png]]`). Code and inline code are no references. An address in a piece of
// HTML (the figure a captioned picture is written as, an <img> of a width, an <a href>) is one where a move asks (`html`: read as a
// link's is, htmlWithin; a comment's never). Each is read as the folder's runtime reads it (folder-links.mjs): a Markdown link's
// address from the document's folder (`/…` from the root; in an Obsidian vault, from the root too when that is where the
// file is: `exists`), its %-escapes undone, its `?query` and `#anchor` kept as written; a wikilink as Obsidian finds it
// (the exact path from the document's folder, then from the root, then the one document of that name).
//
// Written again in the way it was written: `<…>` stays `<…>`; `%20` (or every character %-escaped) stays so; `/…` from the
// root stays from the root, `./x` keeps its `./`, a vault's path from its root stays one; a wikilink written as a bare
// name stays a bare name while that name leads to one document alone (Obsidian's shortest path), else it is the path from
// the root (as Obsidian writes it then); `.md` left off stays off; the heading and the alias of a wikilink and the anchor
// of a link are kept.
//
// In a vault (ob-relink, as Obsidian 1.14.4 was seen to rewrite them: "frontmatter links replaced in place", "markdown link
// text follows the new basename or link path when it was the old one"): a wikilink or an embed in a value of the YAML front
// matter is a reference too (`up: "[[A]]"`, `- "[[A|甲]]"`, `rel: [[A]]` unquoted, which YAML reads as a list in a list),
// written again by the rules of the body's, its target's characters alone, its quotes and every other byte as they were; one
// whose rewrite the YAML would read otherwise than the same value with the new name (checked by reading it again), or that
// stands in a value with an anchor or a type tag of its own, is left as written and said apart (`kept`), never an error. A
// Markdown link's or picture's text that is the old file's name (`[A](A.md)`, its extension off) or the old address's path
// (`[sub/A](sub/A.md)`, read as written, `.md` off) follows to the new one; any other text, and a wikilink's alias, as written.
//
// A folder of a vault added alone (K2 of the Obsidian alignment: `dialect.inner`, its path in the vault, folder-links.mjs
// vaultInner) reads and writes a path from the root as the vault does, from the vault's root: `[[a/notes/x]]`, `/a/x.md` and
// a vault's `a/x.md` lead into the folder (`inner` "a") and are written again with their `a/`; one that is not into it
// (`[[pages/x]]`: a note of the vault elsewhere, maybe) is no reference, never written over. The front matter's wikilinks
// and embeds are read and written so too (`up: "[[a/notes/x]]"` written `up: "[[a/notes/y]]"`).

const MARKDOWN = /\.(?:md|markdown)$/i;
const parentOf = (relative) => (relative.includes("/") ? relative.slice(0, relative.lastIndexOf("/")) : "");
const baseOf = (relative) => relative.slice(relative.lastIndexOf("/") + 1);
const keyOf = (relative, platform) => {
  const joined = String(relative).split(/[\\/]+/).filter(Boolean).join("/").normalize("NFC");
  return platform === "win32" || platform === "darwin" ? joined.toLowerCase() : joined;
};
const plainOf = (relative) => String(relative).split(/[\\/]+/).filter(Boolean).join("/");

/**
 * What moves where: `list` [{ from, to }] (relative paths, posix; a folder's path moves what is in it). Returns
 * `moved(relative)`: the path `relative` has after the move, or null when it does not move. Names compared as the file
 * system compares them (`platform`: no case on Windows and macOS).
 */
export function movesOf(list, { platform = process.platform } = {}) {
  // By their keys, a path's own first and then each folder's above it: hundreds may move at once, and every link of every document
  // asked about is asked here. Of several it is at or below, the first of the list, as ever.
  const entries = new Map();
  list.forEach(({ from, to }, at) => {
    const key = keyOf(from, platform);
    if (key && !entries.has(key)) entries.set(key, { at, to: plainOf(to), depth: key.split("/").length });
  });
  return (relative) => {
    let found = null;
    for (let key = keyOf(relative, platform); key; key = parentOf(key)) {
      const entry = entries.get(key);
      if (entry && (!found || entry.at < found.at)) found = entry;
    }
    return found && [found.to, ...plainOf(relative).split("/").slice(found.depth)].join("/");
  };
}

// ---------- reading a link's address where it is written ----------

// After `at` in `source`: spaces and tabs, and one line ending (a definition's address may start on the next line).
function skipSpace(source, at, { lines = 1 } = {}) {
  let left = lines;
  while (at < source.length) {
    const character = source[at];
    if (character === " " || character === "\t") at++;
    else if ((character === "\n" || character === "\r") && left > 0) {
      left--;
      at += character === "\r" && source[at + 1] === "\n" ? 2 : 1;
    } else break;
  }
  return at;
}

// A link's destination at `at` (CommonMark 6.6): { start, end, angle } (the address's characters, without < >), and where
// it ends (`after`); null when there is none there.
function destinationAt(source, at) {
  if (source[at] === "<") {
    for (let end = at + 1; end < source.length; end++) {
      const character = source[end];
      if (character === "\\") { end++; continue; }
      if (character === "\n" || character === "\r" || character === "<") return null;
      if (character === ">") return { start: at + 1, end, angle: true, after: end + 1 };
    }
    return null;
  }
  let depth = 0;
  let end = at;
  for (; end < source.length; end++) {
    const character = source[end];
    if (character === "\\" && end + 1 < source.length) { end++; continue; }
    if (/\s/.test(character) || character.charCodeAt(0) < 32) break;
    if (character === "(") depth++;
    else if (character === ")") {
      if (depth === 0) break;
      depth--;
    }
  }
  return end > at && depth === 0 ? { start: at, end, angle: false, after: end } : null;
}

// A link's title at `at` ("…", '…', (…)), where it ends; `at` itself for none.
function titleEnd(source, at) {
  const open = source[at];
  const close = open === '"' ? '"' : open === "'" ? "'" : open === "(" ? ")" : null;
  if (!close) return at;
  for (let end = at + 1; end < source.length; end++) {
    if (source[end] === "\\") { end++; continue; }
    if (source[end] === close) return end + 1;
  }
  return -1;
}

// The destination of an inline link or picture whose source is `source` (`[…](dest "title")`): the first `](` after which a
// destination, a title and the closing `)` end it exactly. null for none (an autolink, a reference link).
function inlineDestination(source) {
  for (let at = source.indexOf("]("); at >= 0; at = source.indexOf("](", at + 1)) {
    const start = skipSpace(source, at + 2);
    if (source[start] === ")" && start === source.length - 1) return { start, end: start, angle: false, empty: true };
    const found = destinationAt(source, start);
    if (!found) continue;
    let end = skipSpace(source, found.after);
    if (end > found.after) end = titleEnd(source, end);
    if (end < 0) continue;
    end = skipSpace(source, end);
    if (source[end] === ")" && end === source.length - 1) return { ...found, bracket: at };
  }
  return null;
}

// The destination of a definition whose source is `source` (`[label]: dest "title"`): after the label's `]:`.
function definitionDestination(source) {
  let at = 1;
  for (; at < source.length; at++) {
    if (source[at] === "\\") { at++; continue; }
    if (source[at] === "]") break;
  }
  if (source[at + 1] !== ":") return null;
  return destinationAt(source, skipSpace(source, at + 2));
}

// The parts of an address as written: its path, and what follows it (`?query`, `#anchor`), kept as they are.
function addressParts(written) {
  const cut = written.search(/[?#]/);
  return cut < 0 ? { path: written, tail: "" } : { path: written.slice(0, cut), tail: written.slice(cut) };
}

const WEB = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
// An address that %-escapes what is not ASCII (a byte of 0x80 or more): written again so, every such character escaped.
const ESCAPED_WIDE = /%[89a-f][0-9a-f]/i;

// A path as an address is written: as the old address was (`angle`: <…> keeps its characters; %-escaped wholly when the old
// one escaped what is not ASCII, else only what Markdown would read otherwise: spaces, parentheses, < > and backslashes).
function pathWritten(relative, { angle, encoded }) {
  if (angle) return relative.replace(/[<>]/g, (character) => encodeURIComponent(character));
  if (encoded) return relative.split("/").map((part) => encodeURIComponent(part).replace(/[()]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)).join("/");
  return relative.replace(/[ ()<>\\\t]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

// A path from document `docPath`'s folder to `target` (both relative to the root), as a link writes it: "../x/y.md".
function relativePath(docPath, target) {
  const from = parentOf(docPath);
  const relative = path.posix.relative(from || ".", target || ".");
  return relative;
}

/**
 * The references of Markdown file `file` (its text, a BOM too) of document `from` (its relative path) to paths of the folder:
 * [{ kind ("link", "image", "definition", "wikilink", "embed"), start, end (the part of `file` a rewrite replaces: a link's
 * address, a wikilink's target), written (that part as written), target (the path it leads to, posix, from the root), anchor
 * …, how it is written }]. A web address, an anchor alone, one that climbs out of the folder or a wikilink that names
 * nothing is none (`named(name)`: the path of the file an embed of a bare name names, `![[图.png]]`, as the vault finds it by
 * its name: folder-runtime's wikiPicture; none, such an embed is none either). `html`: each piece of HTML of it too, a block's
 * or one among a paragraph's words, as { kind: "html", start, end (offsets of `file`), source }: no link of Markdown, its
 * attributes read by relinkHtml (a move across columns takes along the pictures its <img>s show). `docs`: [{ path }] the
 * documents of the folder (a wikilink's by name); `exists(relative)`: whether a path of the folder is there (a vault's
 * Markdown link read from its root when that is where its file is); `dialect`: the folder's (wikilinks: Obsidian's [[…]]
 * read; obsidian: a vault; absolute: the vault writes a Markdown link's path from its root, app.json's newLinkFormat
 * "absolute", so a path both places have is read from the root; inner: a folder of a vault added alone, its path in the
 * vault, a path from the root read from the vault's). Read in the Markdown worker
 * within a time (src/formats/markdown/bounded.mjs): a file too costly to read names none (its links written again by no rename).
 * A link's or picture's `label` ({ start, end, written }: its text, the part of `file` between [ and ]). With `dialect.wikilinks`
 * the wikilinks and embeds of its YAML front matter too (frontLinks), each with `front` (what relinkMarkdown checks a rewrite of
 * it by; `front.held`: why it is never written, "anchor", "tag" or "shape"); a front matter the YAML package refuses, or one
 * larger than FRONT_MOST, names none.
 */
export function referencesTo(file, options = {}) {
  return referencesRead(file, options).found;
}

// referencesTo's, and the place of the file's note of a vault's embeds' sides (`note`: { start, end } of `file`, or null).
// `whole` (relinkAcross's): each wikilink and embed of the body with `whole` ({ start, end, source }: the whole of it, [[ to ]], as a
// move across folders may write it as a Markdown link), and a wikilink to a heading of the file itself (`[[#标题]]`: no target) as
// { kind, wiki, self: true, whole }. `spaced`: what was meant for a link and is none, its address having a bare space, as a reference of
// that kind (check.mjs referencesOf's), read as a link's.
function referencesRead(file, { from, dialect = {}, docs = [], exists = () => false, beyond = null, named = null, html = false, spaced = false, whole = false } = {}) {
  const text = String(file ?? "");
  const got = referencesIn(text, dialect, { html, spaced });
  if (!got) return { found: [], note: null };
  const inner = typeof dialect.inner === "string" ? dialect.inner : "";
  const shift = got.bom ? 1 : 0;
  const found = [];
  if (dialect.wikilinks) {
    for (const link of frontLinks(text, got.front, shift)) {
      // Read as the body's are (a folder of a vault added alone: `inner`, its paths from the vault's root), written so again.
      const read = wikiReference(link.source, { kind: link.embed ? "embed" : "wikilink", start: link.start }, { from, docs, exists, named, inner });
      if (read) found.push({ ...read, front: link.front });
    }
  }
  for (const { source, ...reference } of got.references) {
    if (reference.kind === "html") {
      found.push({ kind: "html", start: reference.start + shift, end: reference.end + shift, source });
      continue;
    }
    if (reference.kind === "wikilink" || reference.kind === "embed") {
      const read = wikiReference(source, reference, { from, docs, exists, named, inner });
      const all = whole ? { start: reference.start + shift, end: reference.start + shift + source.length, source } : null;
      if (read) found.push({ ...read, start: read.start + shift, end: read.end + shift, ...(all ? { whole: all } : {}) });
      else if (all && reference.kind === "wikilink" && selfHeading(source)) found.push({ kind: "wikilink", wiki: true, self: true, start: all.start, end: all.end, written: "", whole: all });
      continue;
    }
    const place = reference.kind === "spaced" ? { start: 0, end: source.length, angle: false } : reference.kind === "definition" ? definitionDestination(source) : inlineDestination(source);
    if (!place || place.empty) continue;
    const written = source.slice(place.start, place.end);
    const address = unescaped(written);
    if (!address || WEB.test(address.trim()) || address.startsWith("#")) continue;
    const { path: pathPart, tail } = addressParts(written);
    if (!pathPart) continue;
    let target = linkTarget(from, address, { inner });
    let mode = pathPart.startsWith("/") ? "root" : pathPart.startsWith("./") ? "dot" : "relative";
    // Out of the folder into another registered folder (`beyond`): its path from the root, its leading ".."s kept.
    if (target.kind === "outside" && beyond && mode !== "root") {
      const loose = looseTarget(from, address);
      if (loose !== null && beyond(loose)) {
        found.push({
          kind: reference.kind, start: reference.start + place.start + shift, end: reference.start + place.end + shift, written, target: loose,
          tail, mode: "relative", outside: true, angle: place.angle, encoded: ESCAPED_WIDE.test(pathPart), folder: pathPart.endsWith("/"), ...labelOf(source, place, reference.start + shift),
        });
      }
      continue;
    }
    if (target.kind !== "path" || !target.path) continue;
    // A vault's Markdown link is read from its root too (as Obsidian reads one, "absolute" links: folder-runtime pictureOf):
    // when only the root has it, or when the vault writes its links so (`dialect.absolute`: app.json's newLinkFormat) and
    // the root has it too.
    if (mode !== "root" && mode !== "dot" && dialect.obsidian && (!exists(target.path) || dialect.absolute)) {
      const fromRoot = linkTarget(from, address, { inner, root: true });
      if (fromRoot.kind === "path" && fromRoot.path && exists(fromRoot.path)) {
        target = fromRoot;
        mode = "vault";
      }
    }
    found.push({
      kind: reference.kind, start: reference.start + place.start + shift, end: reference.start + place.end + shift, written, target: target.path,
      tail, mode, angle: place.angle, encoded: ESCAPED_WIDE.test(pathPart), folder: pathPart.endsWith("/"), ...(inner && (mode === "root" || mode === "vault") ? { inner } : {}),
      ...labelOf(source, place, reference.start + shift),
    });
  }
  const note = got.note ? { start: got.note.start + shift, end: got.note.end + shift } : null;
  return { found: found.sort((a, b) => a.start - b.start), note };
}

// The text of an inline link or picture whose source is `source` (at `at` of the file), its destination at `place`: { label:
// { start, end, written } }, or nothing (a definition, a reference link).
function labelOf(source, place, at) {
  const open = source.startsWith("![") ? 2 : source.startsWith("[") ? 1 : 0;
  if (!open || place.bracket === undefined || place.bracket < open) return {};
  return { label: { start: at + open, end: at + place.bracket, written: source.slice(open, place.bracket) } };
}

// A wikilink or an embed (`source`: `[[…]]` or `![[…]]`, at `reference`): its target's place and what it leads to.
function wikiReference(source, reference, { from, docs, exists, named = null, inner: vaultIn = "" }) {
  const embed = reference.kind === "embed";
  const open = embed ? 3 : 2;
  const inner = source.slice(open, source.length - 2);
  // The target ends at the heading's #, at the alias's | (\| in a table's cell).
  let end = inner.length;
  for (let at = 0; at < inner.length; at++) {
    if (inner[at] === "#" || inner[at] === "|") { end = at; break; }
    if (inner[at] === "\\" && inner[at + 1] === "|") { end = at; break; }
  }
  let start = 0;
  while (start < end && /\s/.test(inner[start])) start++;
  while (end > start && /\s/.test(inner[end - 1])) end--;
  const written = inner.slice(start, end);
  if (!written) return null;
  const base = { kind: reference.kind, start: reference.start + open + start, end: reference.start + open + end, written, wiki: true, extension: MARKDOWN.test(written) || /\.[a-z0-9]+$/i.test(baseOf(written)), ...(vaultIn ? { inner: vaultIn } : {}) };
  // A path is Obsidian's from the vault's root (a folder of a vault added alone: its path in the vault, `vaultIn`, before the
  // folder's), unless it says ./ or ../, or only the document's folder has it.
  const dotted = written.startsWith("./") || written.startsWith("../");
  const found = wikiTarget(docs, from, written, { inner: vaultIn });
  if (found.doc) {
    const rooted = sameKey(found.doc.path, inVault(plainPath(written), vaultIn));
    const style = !written.includes("/") ? "bare" : dotted || !rooted ? "relative" : "root";
    return { ...base, target: found.doc.path, style, doc: true };
  }
  if (found.ambiguous) return null;
  // Not a document: a file by its path (a picture's embed, `![[assets/图.png]]`), from the root, or the document's folder; by its
  // name alone (`![[图.png]]`) the one the vault finds by it (`named`), written again as a path from the root once it moves.
  if (!written.includes("/")) {
    const at = embed && named ? named(written) : null;
    return at ? { ...base, target: at, style: "bare", doc: false } : null;
  }
  const rooted = dotted ? null : inVault(plainPath(written), vaultIn);
  if (rooted && exists(rooted)) return { ...base, target: rooted, style: "root", doc: false };
  const relative = plainPath(`${parentOf(from)}/${written}`);
  if (relative && exists(relative)) return { ...base, target: relative, style: "relative", doc: false };
  return null;
}

// A path of the folder made plain ("." and ".." worked out), or null when it climbs out of it.
function plainPath(relative) {
  const parts = [];
  for (const part of String(relative).replaceAll("\\", "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}
// A wikilink's inside as its parts (wikiParts: target, heading, alias), a table's `\|` read as the bar it is.
const wikiInside = (source) => wikiParts(source.slice(source.startsWith("!") ? 3 : 2, source.length - 2).replace(/\\\|/g, "|"));
// Whether a wikilink leads to a heading of its own file (`[[#标题]]`: no target, a heading).
const selfHeading = (source) => {
  const parts = wikiInside(source);
  return !parts.target && Boolean(parts.heading);
};
// Whether `found` is the document `candidate` names, .md added or not (wikiTarget's exact match from the document's folder).
const sameKey = (found, candidate) => {
  if (candidate === null) return false;
  const a = found.toLowerCase();
  const b = candidate.toLowerCase();
  return a === b || a === `${b}.md` || a === `${b}.markdown`;
};

/**
 * Markdown file `file` (its text, a BOM too) of the document at `from` moving to `to` (the same when it stays: another file
 * moves), each of its references written for where it leads after the move: `moved(relative)` the path a path has after it
 * (movesOf), null for one that stays. `docsBefore`, `docsAfter`: [{ path }] the folder's documents before and after the move
 * (a wikilink's by name, before; whether a bare name still leads to one document alone, after); `exists(relative)`: whether
 * a path of the folder is there now (before the move). Returns { text, changes: [{ start, end, before, after, target, to }] }:
 * `changes` empty, `text` the file, when nothing needs writing again (a reference that still leads where it should is left
 * as written). `named`: referencesTo's (an embed of a bare name). `html`: the attributes of its pieces of HTML too, as relinkHtml
 * writes a Gallery document's, each address read as a link's of the file is (htmlWithin: only one that leads to something there,
 * which every one does where `exists` is not given). `spaced`: [{ start, end, before, target }] what was meant for a link and is
 * none, its address having a bare space (`[周会](会议/12-18 周会.md)`), and would be written again were it one: never written, for the
 * caller to say. In a vault (`dialect.obsidian`) a link's
 * or picture's text that was the old file's name or the old address's path follows (a change of its own, `label: true`), and the
 * links of the front matter are written in place (`front: true`) where reading the YAML again gives the same data but for them;
 * `kept`: [{ start, end, before, after, target, to, why }] those of the front matter that lead elsewhere now but are left as
 * written (`why`: "anchor", "tag", "shape" (not written as YAML reads it), "yaml" (the rewrite reads otherwise)). `labels`: null
 * (every text by that rule), or the places of the texts that may follow ([{ start, end }] of `file`): the other way of a move (its
 * 撤销, the file written since by someone else: folder-batch.mjs linksBack) gives where the texts the move changed stand now, so
 * that it puts those back and never changes one the reader wrote that happens to be the new name or path.
 * `across` (relinkAcross's, a move across registered folders): what each reference becomes, decided by it ({ reference, target }
 * written by this folder's rules, `to` and `docsAfter` the folder it stands in after the move; { written, to } an address of its
 * own; { whole, after } the whole wikilink written anew; null left), its `html` the attributes' (relinkHtml's `across`), its
 * `dialect` the one the file is written by after the move (a link's text that follows, in a vault).
 */
export function relinkMarkdown(file, { from, to = from, moved = () => null, dialect = {}, docsBefore = [], docsAfter = null, exists: given = null, beyond = null, named = null, html = false, labels = null, platform = process.platform, across = null } = {}) {
  const text = String(file ?? "");
  const after = docsAfter ?? docsBefore.map((doc) => ({ ...doc, path: moved(doc.path) ?? doc.path }));
  const exists = given ?? (() => false);
  const there = given ?? (() => true);
  const changes = [];
  const kept = [];
  const spaced = [];
  const fronts = new Map(); // a front matter's context -> its links' changes, checked together below
  const embeds = new Map(); // an embed's target as written -> its change, of those written again (the note's lines follow them)
  const pictures = new Map(); // a Markdown picture's address as written -> its change, of those written again (a crop's line follows)
  const read = referencesRead(text, { from, dialect, docs: docsBefore, exists, beyond: across ? across.beyond : to === from ? null : beyond, named, html, spaced: html && !across, whole: Boolean(across) });
  const pieces = across ? { across: across.html ?? null } : { across: htmlWithin({ from, to, moved, dialect, exists: there, beyond, platform }), asLinks: true };
  for (const reference of read.found) {
    if (reference.kind === "html") {
      if (!/=|<style/i.test(reference.source)) continue; // (a closing tag, a <br>: no address)
      for (const change of relinkHtml(reference.source, { from, to, moved, ...pieces }).changes) {
        const placed = { ...change, start: change.start + reference.start, end: change.end + reference.start };
        changes.push(placed);
        // (A picture written as HTML, a figure of its caption or an <img> of its width: a crop's line follows its src as read.)
        const read = decodeEntities(change.before).trim();
        if (!pictures.has(read)) pictures.set(read, { ...placed, after: decodeEntities(change.address ?? change.after).trim() });
      }
      continue;
    }
    let target;
    let written;
    if (across) {
      const decided = across.reference(reference);
      if (!decided) continue;
      // A wikilink that reaches no more as one (another folder, a folder that reads none): the whole of it written as a Markdown link.
      if (decided.whole) {
        if (decided.after !== decided.whole.source) changes.push({ start: decided.whole.start, end: decided.whole.end, before: decided.whole.source, after: decided.after, target: reference.target ?? "", to: decided.to, wiki: true });
        continue;
      }
      if (decided.written !== undefined) ({ written, to: target } = decided);
      else {
        target = decided.target;
        written = decided.reference.wiki ? wikiWritten(decided.reference, { to, target, docs: after, platform }) : linkWritten(decided.reference, { to, target, platform });
      }
    } else {
      // A path out of the folder never moves with it.
      target = reference.outside ? reference.target : moved(reference.target) ?? reference.target;
      // Nothing moved that it depends on: the file stays where it is and so does what it names.
      if (to === from && target === reference.target) continue;
      written = reference.wiki ? wikiWritten(reference, { to, target, docs: after, platform }) : linkWritten(reference, { to, target, platform });
    }
    if (written === null || written === reference.written) continue;
    if (reference.kind === "spaced") {
      if (there(reference.target)) spaced.push({ start: reference.start, end: reference.end, before: reference.written, target: reference.target });
      continue;
    }
    const change = { start: reference.start, end: reference.end, before: reference.written, after: written, target: reference.target, to: target };
    if (reference.front) {
      if (reference.front.held) kept.push({ ...change, why: reference.front.held });
      else {
        if (!fronts.has(reference.front.context)) fronts.set(reference.front.context, []);
        fronts.get(reference.front.context).push({ ...change, front: reference.front });
      }
      continue;
    }
    const follows = labels === null || labels.some((each) => each.start === reference.label?.start && each.end === reference.label?.end);
    const label = (across?.dialect ?? dialect).obsidian && reference.label && follows ? labelWritten(reference, written, target) : null;
    if (label !== null) changes.push({ start: reference.label.start, end: reference.label.end, before: reference.label.written, after: label, target: reference.target, to: target, label: true });
    changes.push(change);
    if (reference.wiki && reference.kind === "embed" && !embeds.has(reference.written)) embeds.set(reference.written, change);
    if (reference.kind === "image" && !pictures.has(reference.written)) pictures.set(reference.written, change);
  }
  // A vault's note of its embeds' sides (S8 of the Obsidian alignment, table-looks.mjs: `{"picture":1,"src":"a.png","side":"right"}`)
  // names each embed by its target as written: a line whose embed's target is written again names the new one, in the same
  // write (a change of its own, `note: true`, of that embed's target), so that the embed keeps its side (S8's check).
  if (read.note && embeds.size) {
    let at = read.note.start;
    for (const line of text.slice(read.note.start, read.note.end).split(/(?<=\n)/)) {
      const body = line.replace(/\r?\n$/, "");
      for (const [written, change] of embeds) {
        const moved = pictureLineMoved(body, written, change.after);
        if (moved !== null) {
          changes.push({ start: at, end: at + body.length, before: body, after: moved, target: change.target, to: change.to, note: true });
          break;
        }
      }
      at += line.length;
    }
  }
  // A note's line of a cropped picture (052-md-image, table-looks.mjs: `{"image":3,"src":"assets/c.png","original":"assets/p.png",
  // "crop":"…"}`) names its picture by its address as written and the picture it was cropped from by the address the page gave it:
  // the first follows its picture's change, the second is written for where it leads after the move as an <img>'s src is
  // (relinkHtml), in the same write (a change of its own, `note: true`), so that the picture keeps its crop and 裁剪图片 its original.
  // (A move of the original alone is none of this file's references: its line is left so; docs/folders.md "Captions and crops".)
  if (read.note) {
    let at = read.note.start;
    for (const line of text.slice(read.note.start, read.note.end).split(/(?<=\n)/)) {
      const body = line.replace(/\r?\n$/, "");
      let led = null; // the change the line follows (its picture's, else its original's): its target and where it leads now
      const src = (address) => {
        const change = pictures.get(address);
        if (change) led = change;
        return change?.after ?? address;
      };
      const original = (address) => {
        const made = relinkHtml(`<img src="${escapeAttribute(address)}">`, { from, to, moved, beyond, across: across?.html ?? null });
        const value = made.changes.length ? /^<img src="([^"]*)">$/.exec(made.text)?.[1] : undefined;
        if (value !== undefined) led ??= made.changes[0];
        return value === undefined ? address : decodeEntities(value);
      };
      const written = cropLineMoved(body, { src, original });
      if (written !== null && led) changes.push({ start: at, end: at + body.length, before: body, after: written, target: led.target, to: led.to, note: true });
      at += line.length;
    }
  }
  for (const [context, edits] of fronts) {
    const { written, left } = frontWritten(context, edits);
    for (const { front, ...change } of written) changes.push({ ...change, front: true });
    for (const { front, ...change } of left) kept.push({ ...change, why: "yaml" });
  }
  changes.sort((a, b) => a.start - b.start);
  kept.sort((a, b) => a.start - b.start);
  if (!changes.length) return { text, changes, kept, spaced };
  return { text: splicedText(text, changes), changes, kept, spaced };
}

/**
 * What an address in a piece of HTML of the Markdown file at `from` going to `to` becomes, within its folder (relinkHtml's `across`,
 * with `asLinks`): read as referencesTo reads a link's and as the page finds a picture's (./markdown-picture.mjs), from the file's
 * folder, "/…" from the root, in a vault from its root too; its `./`, its `/` at the end and a path from the root stay so. null, left
 * as written: one that leads where it should, one to nothing (`exists`; so one out of the folder comes back as it was, for from the
 * file's new place it reads as a path of the folder nothing is at), one out of the folder into none that is registered (`beyond`).
 */
function htmlWithin({ from, to, moved, dialect, exists, beyond, platform }) {
  const inner = typeof dialect.inner === "string" ? dialect.inner : "";
  return (decoded) => {
    const rooted = /^[\\/]/.test(decoded);
    const readFrom = (dir) => plainPath(`${dir}/${decoded}`);
    let target = rooted ? inVault(readFrom(""), inner) : readFrom(parentOf(from));
    let fromRoot = rooted;
    if (target === null) {
      if (rooted || to === from || !beyond) return null;
      const loose = looseTarget(from, encodeURIComponent(decoded));
      if (loose === null || !beyond(loose) || looseTarget(to, encodeURIComponent(decoded)) === loose) return null;
      return { next: relativeOut(parentOf(to), loose).split("/"), target: loose, to: loose };
    }
    if (!rooted && dialect.obsidian && !/^\.[\\/]/.test(decoded) && (!exists(target) || dialect.absolute)) {
      const vaults = inVault(readFrom(""), inner);
      if (vaults && exists(vaults)) [target, fromRoot] = [vaults, true];
    }
    if (!target) return null;
    const goes = moved(target) ?? target;
    const again = fromRoot ? target : readFrom(parentOf(to));
    if ((again !== null && keyOf(again, platform) === keyOf(goes, platform)) || !exists(target)) return null;
    let written = fromRoot ? `${rooted ? "/" : ""}${fromVaultRoot(goes, inner)}` : relativePath(to, goes) || ".";
    if (!fromRoot && /^\.[\\/]/.test(decoded) && !/^\.\.?(?:\/|$)/.test(written)) written = `./${written}`;
    if (/[\\/]$/.test(decoded)) written += "/";
    return { next: written.split("/"), target, to: goes };
  };
}

// `text` with each of `list` ({ start, end, after }: offsets of `text` plus `base`, none overlapping another) put in, in one pass
// (a front matter of thousands of links is never copied once for each).
function splicedText(text, list, base = 0) {
  const parts = [];
  let at = 0;
  for (const { start, end, after } of [...list].sort((a, b) => a.start - b.start)) {
    parts.push(text.slice(at, start - base), after);
    at = end - base;
  }
  parts.push(text.slice(at));
  return parts.join("");
}

// A link's or picture's text written for its new place (`written` its new address, `target` where it leads now), or null to leave
// it: the old file's name (its extension off: Obsidian's basename) becomes the new one's; the old address's path, %-escapes read
// and `.md` off, becomes the new address's; any other text stays. Written so that Markdown reads it as those characters.
function labelWritten(reference, written, target) {
  // A text holding a link, a picture or HTML of its own (a bracket, a < not escaped) or a line break is no file's name: left, so
  // that no change of it ever overlaps one of what it holds.
  if (/(?<!\\)[[\]<]|[\r\n]/.test(reference.label.written)) return null;
  const text = unescaped(reference.label.written);
  const linkPath = (address) => escapesRead(addressParts(unescaped(address)).path).replace(MARKDOWN, "");
  let next = null;
  if (text === stemOf(reference.target)) next = stemOf(target);
  else if (text === linkPath(reference.written)) next = linkPath(written);
  return next === null || next === text ? null : labelEscaped(next);
}
// A file's name without its extension (Obsidian's TFile.basename: "pic.png" -> "pic"; a dot name as it is).
const stemOf = (relative) => {
  const name = baseOf(relative);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
};
// `text` as a link's text that Markdown (and Obsidian's) reads as those characters: a backslash before each character that would
// read otherwise there (brackets, code, emphasis, HTML, math, a table's |, a tag's # at a word's start, an entity's &, == ~~ %%).
function labelEscaped(text) {
  const chars = [...text];
  const word = (character) => /[\p{L}\p{N}]/u.test(character ?? "");
  return chars.map((character, at) => {
    const before = chars[at - 1];
    const after = chars[at + 1];
    let escape = "\\`*[]<$|".includes(character);
    if (character === "_") escape = !(word(before) && word(after));
    else if (character === "#") escape = !before || /\s/.test(before);
    else if (character === "&") escape = /^#?[a-z0-9]+;/i.test(chars.slice(at + 1).join(""));
    else if ("=~%".includes(character)) escape = before === character || after === character;
    return escape ? `\\${character}` : character;
  }).join("");
}

// ---------- the links of a vault's front matter ----------

// The largest front matter whose links are read (its characters): a larger one names none, as a file too costly to read.
const FRONT_MOST = 256 * 1024;
const FRONT_LINK = /(!?)\[\[([^[\]\r\n]+?)\]\]/g;

// The code spans of `text` ([start, end) each): a run of backticks to the next run of as many.
function codeSpans(text) {
  const runs = [...text.matchAll(/`+/g)];
  const spans = [];
  for (let at = 0; at < runs.length; at++) {
    const close = runs.findIndex((run, index) => index > at && run[0].length === runs[at][0].length);
    if (close < 0) continue;
    spans.push([runs[at].index, runs[close].index + runs[close][0].length]);
    at = close;
  }
  return spans;
}
// The wikilinks and embeds among `text`'s words (on one line each, as the body's: check.mjs WIKILINK): [{ index, text, embed }],
// none in a code span or after a backslash.
function linksAmong(text) {
  const spans = text.includes("`") ? codeSpans(text) : [];
  const found = [];
  for (const match of text.matchAll(FRONT_LINK)) {
    if (text[match.index - 1] === "\\") continue;
    if (spans.some(([start, end]) => match.index >= start && match.index < end)) continue;
    found.push({ index: match.index, text: match[0], embed: Boolean(match[1]) });
  }
  return found;
}
// What a YAML document reads as, node by node in its order ([kind, place, …]: a scalar's typed value, a collection's kind and
// style, an alias's name, each one's anchor and tag): what a rewrite of its links keeps but for the values it changes.
function shapeOf(doc) {
  const shape = [];
  const own = (node) => [node.anchor ?? "", node.tag ?? ""];
  visit(doc, {
    Scalar: (key, node) => { shape.push(["scalar", String(key), typeof node.value, node.value === null || node.value === undefined ? null : String(node.value), ...own(node)]); },
    Map: (key, node) => { shape.push(["map", String(key), Boolean(node.flow), ...own(node)]); },
    Seq: (key, node) => { shape.push(["seq", String(key), Boolean(node.flow), ...own(node)]); },
    Alias: (key, node) => { shape.push(["alias", String(key), node.source]); },
  });
  return shape;
}
const readYaml = (inner) => {
  try {
    const doc = parseDocument(inner, { prettyErrors: false });
    return doc.errors.length ? null : doc;
  } catch {
    return null;
  }
};

/**
 * The wikilinks and embeds of the YAML front matter of `file` (`front`: the worker's { kind, start, end }, offsets of the text
 * without its BOM, `shift` 1 for one): [{ start (of `file`), source ("[[…]]", "![[…]]"), embed, front: { context, node, link
 * (where the link starts), value, own, held } }]. A link in a value (a key names nothing), quoted or not, a block scalar's too, written on one line; and `rel: [[A]]`
 * unquoted (a list in a list, its one item a plain name: the link as written). `node` is the value's place in shapeOf's order,
 * `value` where the link starts in the value as read (-2 for the unquoted list: its value is what stands between [[ and ]]),
 * so that frontWritten knows what the value reads as once the link is written again; `own` the value's own characters ({ start,
 * end } of the front matter's inside, `list` for the unquoted list), which frontWritten reads by themselves. `held`: a value with
 * its own anchor or tag ("anchor", "tag"), or one whose link is not written as YAML reads it ("shape": an escape in it, another
 * count of links).
 */
function frontLinks(file, front, shift) {
  if (!front || front.kind !== "yaml") return [];
  const begin = front.start + shift;
  const source = file.slice(begin, front.end + shift);
  if (source.length > FRONT_MOST || !source.includes("[[")) return [];
  const opening = /\r\n|\n|\r/.exec(source);
  if (!opening) return [];
  const innerStart = opening.index + opening[0].length;
  const innerEnd = Math.max(innerStart, Math.max(source.lastIndexOf("\n"), source.lastIndexOf("\r")) + 1); // the closing fence's line left out
  const inner = source.slice(innerStart, innerEnd);
  const doc = readYaml(inner);
  if (!doc) return [];
  const context = { at: begin + innerStart, inner, shape: shapeOf(doc) };
  const links = [];
  let index = -1;
  const heldOf = (...nodes) => (nodes.some((node) => node?.anchor) ? "anchor" : nodes.some((node) => node?.tag) ? "tag" : null);
  visit(doc, {
    Scalar: (key, node) => {
      index++;
      if (key === "key" || typeof node.value !== "string" || !node.range) return;
      const written = linksAmong(inner.slice(node.range[0], node.range[1]));
      if (!written.length) return;
      const read = linksAmong(node.value);
      const verbatim = read.length === written.length && read.every((each, at) => each.text === written[at].text)
        && written.every((each) => !(node.type === "QUOTE_DOUBLE" && each.text.includes("\\")) && !(node.type === "QUOTE_SINGLE" && each.text.includes("'")));
      const held = heldOf(node) ?? (verbatim ? null : "shape");
      written.forEach((each, at) => {
        const start = context.at + node.range[0] + each.index;
        links.push({ start, source: each.text, embed: each.embed, front: { context, node: index, link: start, value: verbatim ? read[at].index : -1, own: { start: node.range[0], end: node.range[1], list: false }, held } });
      });
    },
    Map: () => { index++; },
    Alias: () => { index++; },
    Seq: (key, node) => {
      index++;
      if (key === "key" || !node.flow || !node.range) return;
      const one = /^\[\[([^[\]\r\n]+)\]\]$/.exec(inner.slice(node.range[0], node.range[1]));
      const item = one && node.items.length === 1 ? node.items[0] : null;
      const leaf = isSeq(item) && item.flow && item.items.length === 1 ? item.items[0] : null;
      if (!isScalar(leaf) || leaf.type !== "PLAIN" || leaf.value !== one[1] || !leaf.range || inner.slice(leaf.range[0], leaf.range[1]) !== one[1]) return;
      // The leaf is shapeOf's next but one (the list in the list first).
      const start = context.at + node.range[0];
      links.push({ start, source: one[0], embed: false, front: { context, node: index + 2, link: start, value: -2, own: { start: node.range[0], end: node.range[1], list: true }, held: heldOf(node, item, leaf) } });
    },
  });
  return links;
}

// The value written by itself (`source`, one value's characters of the front matter: frontLinks' `own`) as YAML reads it: a scalar's
// { type, value } (its string), the unquoted list's (`list`, `rel: [[A]]`) the one name it holds; null for anything else (an
// error, another kind, an anchor or a tag of its own, a value no string).
function aloneRead(source, list) {
  const node = readYaml(source)?.contents;
  if (list) {
    const item = isSeq(node) && node.flow && !node.anchor && !node.tag && node.items.length === 1 ? node.items[0] : null;
    const leaf = isSeq(item) && item.flow && !item.anchor && !item.tag && item.items.length === 1 ? item.items[0] : null;
    return isScalar(leaf) && leaf.type === "PLAIN" && !leaf.anchor && !leaf.tag && typeof leaf.value === "string" ? { type: "PLAIN", value: leaf.value } : null;
  }
  return isScalar(node) && !node.anchor && !node.tag && typeof node.value === "string" ? { type: node.type, value: node.value } : null;
}
// The most links of one value tried one by one by aloneHolds when they do not hold together, and the reads of the whole front
// matter frontWritten makes past its first: what bounds the work of a front matter of many links (FRONT_MOST bounds its size).
const ALONE_MOST = 8;
const READS_MOST = 8;

/**
 * The changes `edits` (relinkMarkdown's, each with its link's `front`) of the front matter `context` that can be written: `written`
 * those for which the YAML read again gives the same data but for the values they change (each value with its link's target
 * replaced), `left` the others. All of them when they hold together (one read of the whole). Else each value is read by itself
 * with its links written (aloneHolds: its own characters, never the whole once for each link: a front matter of a thousand links
 * one of which YAML would read otherwise stays two reads of it and a thousand of a value), and those that held are read together,
 * halved until what holds is found (READS_MOST reads of the whole at most; past them what is not yet known to hold is left).
 */
function frontWritten(context, edits) {
  const holds = (some) => {
    const doc = readYaml(splicedText(context.inner, some, context.at));
    if (!doc) return false;
    const expected = context.shape.map((entry) => [...entry]);
    for (const [node, list] of byNodeOf(some)) {
      const entry = expected[node];
      if (!entry || entry[0] !== "scalar" || typeof entry[3] !== "string") return false;
      const value = valueWritten(entry[3], list);
      if (value === null) return false;
      entry[3] = value;
    }
    return JSON.stringify(shapeOf(doc)) === JSON.stringify(expected);
  };
  if (holds(edits)) return { written: edits, left: [] };
  const maybe = [];
  for (const list of byNodeOf(edits).values()) {
    if (aloneHolds(context, list) !== false) maybe.push(...list);
    else if (list.length > 1 && list.length <= ALONE_MOST) for (const edit of list) if (aloneHolds(context, [edit]) !== false) maybe.push(edit);
  }
  let reads = READS_MOST;
  const largest = (list) => {
    if (!list.length || reads <= 0) return [];
    reads--;
    if (holds(list)) return list;
    if (list.length === 1) return [];
    const half = Math.ceil(list.length / 2);
    const first = largest(list.slice(0, half));
    const second = largest(list.slice(half));
    if (!first.length || !second.length) return first.length ? first : second;
    if (reads > 0 && (reads--, holds([...first, ...second]))) return [...first, ...second];
    return first.length >= second.length ? first : second;
  };
  const written = largest(maybe);
  return { written, left: edits.filter((edit) => !written.includes(edit)) };
}
// The changes `edits` by the value they are in (their front's `node`), in their order.
function byNodeOf(edits) {
  const byNode = new Map();
  for (const edit of edits) {
    if (!byNode.has(edit.front.node)) byNode.set(edit.front.node, []);
    byNode.get(edit.front.node).push(edit);
  }
  return byNode;
}
// A value as read (`value`) with the links `list` (all of one value) written again: each where its link starts in it, null when
// what stands there is not what the change replaces.
function valueWritten(value, list) {
  const places = list.map((edit) => {
    const at = edit.front.value + (edit.start - edit.front.link);
    return { start: at, end: at + (edit.end - edit.start), after: edit.after, before: edit.before };
  });
  if (places.some(({ start, end, before }) => start < 0 || value.slice(start, end) !== before)) return null;
  return splicedText(value, places);
}
// Whether one value's links `list` written again leave it what it was but for them, read by itself (its own characters alone:
// aloneRead): false when it reads otherwise; null when reading it alone does not give what the whole gave for it (a block
// scalar's indentation told by its parent, `|2`), so that only the whole can tell.
function aloneHolds(context, list) {
  const { own, node } = list[0].front;
  const entry = context.shape[node];
  if (!own || !entry || entry[0] !== "scalar" || typeof entry[3] !== "string") return null;
  const source = context.inner.slice(own.start, own.end);
  const was = aloneRead(source, own.list);
  if (!was || was.value !== entry[3]) return null;
  if (list.some((edit) => edit.start - context.at < own.start || edit.end - context.at > own.end)) return null;
  const edited = splicedText(source, list, context.at + own.start);
  const expected = valueWritten(was.value, list);
  const now = aloneRead(edited, own.list);
  return Boolean(expected !== null && now && now.type === was.type && now.value === expected);
}

// A Markdown link's address for the document at `to` leading to `target`; null to leave it.
function linkWritten(reference, { to, target, platform }) {
  if (reference.outside) {
    const again = looseTarget(to, unescaped(reference.written));
    if (again !== null && keyOf(again, platform) === keyOf(target, platform)) return null;
    let written = relativeOut(parentOf(to), target);
    if (reference.folder && !written.endsWith("/")) written += "/";
    return pathWritten(written, { angle: reference.angle, encoded: reference.encoded }) + reference.tail;
  }
  // Still leading there as written (read from where the file is now): left as it is.
  const inner = reference.inner ?? "";
  const again = linkTarget(to, unescaped(reference.written), { inner });
  if (reference.mode !== "vault" && again.kind === "path" && keyOf(again.path, platform) === keyOf(target, platform)) return null;
  if (reference.mode === "vault" && keyOf(inVault(plainPath(addressParts(unescaped(reference.written)).path), inner) ?? "", platform) === keyOf(target, platform)) return null;
  let written;
  if (reference.mode === "root") written = `/${fromVaultRoot(target, inner)}`;
  else if (reference.mode === "vault") written = fromVaultRoot(target, inner);
  else {
    written = relativePath(to, target);
    if (!written) written = ".";
    if (reference.mode === "dot" && !written.startsWith("../") && written !== ".") written = `./${written}`;
  }
  if (reference.folder && !written.endsWith("/")) written += "/";
  return pathWritten(written, { angle: reference.angle, encoded: reference.encoded }) + reference.tail;
}

// A wikilink's target for the document at `to` leading to `target`; null to leave it.
function wikiWritten(reference, { to, target, docs, platform }) {
  const dropExtension = reference.doc && !reference.extension;
  const named = (relative) => (dropExtension ? relative.replace(MARKDOWN, "") : relative);
  const inner = reference.inner ?? "";
  if (reference.doc) {
    // Still leading there as written: left as it is (a ./ or ../ path only by itself: Obsidian reads it from the file's folder).
    const dotted = reference.written.startsWith("./") || reference.written.startsWith("../");
    const again = dotted ? { doc: docs.find((doc) => sameKey(doc.path, plainPath(`${parentOf(to)}/${reference.written}`))) } : wikiTarget(docs, to, reference.written, { inner });
    if (again.doc && keyOf(again.doc.path, platform) === keyOf(target, platform)) return null;
    if (reference.style === "bare") {
      const bare = named(baseOf(target));
      const found = wikiTarget(docs, to, bare, { inner });
      return found.doc && keyOf(found.doc.path, platform) === keyOf(target, platform) ? bare : named(fromVaultRoot(target, inner));
    }
    if (reference.style === "relative") {
      const relative = relativePath(to, target);
      return named(relative.startsWith("../") ? relative : reference.written.startsWith("./") ? `./${relative}` : relative);
    }
    return named(fromVaultRoot(target, inner));
  }
  // A file by its path.
  if (reference.style === "relative") {
    const relative = relativePath(to, target);
    const kept = plainPath(`${parentOf(to)}/${reference.written}`);
    if (kept !== null && keyOf(kept, platform) === keyOf(target, platform)) return null;
    return reference.written.startsWith("./") && !relative.startsWith("../") ? `./${relative}` : relative;
  }
  // A bare name (the one file the vault finds by it) is compared as written; a path from the root, the vault's.
  const kept = reference.style === "bare" ? plainPath(reference.written) : inVault(plainPath(reference.written), inner);
  return keyOf(kept ?? "", platform) === keyOf(target, platform) ? null : fromVaultRoot(target, inner);
}

// A path of the folder as a path from the root is written: for a folder of a vault added alone (`inner`, its path in the
// vault), from the vault's root, `inner/` before it.
const fromVaultRoot = (target, inner) => (inner ? `${inner}/${target}` : target);

// The attributes of a Gallery HTML document that hold a static reference (2a, 6.4): what a move writes again. A reference a
// script or a stylesheet makes at run time is no attribute here: it is never analysed (docs/folders.md "Gallery HTML").
const HTML_REFERENCES = { a: ["href"], img: ["src"], source: ["src"], video: ["src", "poster"], audio: ["src"], iframe: ["src"], embed: ["src"], object: ["data"], link: ["href"], track: ["src"], script: ["src"] };
// A url(…) of CSS, its address in quotes (whatever stands between them: a data: URL's own quotes, brackets and url(…)) or in none.
const CSS_ADDRESSES = /url\(\s*(?:"([^"\\\n\r\f]*(?:\\[\s\S][^"\\\n\r\f]*)*)"|'([^'\\\n\r\f]*(?:\\[\s\S][^'\\\n\r\f]*)*)'|([^"')\\]*(?:\\[\s\S][^"')\\]*)*))\s*\)/dgi;
// What an address that is no path from the document starts with: a scheme (data:, blob:, https:…), "/" (and "//"), "#" or "?".
const NO_PATH = /^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i;
/** An attribute's value `raw` (as the file has it) as a browser reads it, its character references undone: { text, at(place) }, where a place of the text stands in `raw`. */
function readValue(raw) {
  if (!raw.includes("&")) return { text: raw, at: (place) => place };
  const joints = []; // after each reference: where it ends in the text, and in `raw`
  let text = "";
  let end = 0;
  for (const { 0: written, index } of raw.matchAll(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi)) {
    text += raw.slice(end, index) + decodeEntities(written);
    end = index + written.length;
    joints.push([text.length, end]);
  }
  text += raw.slice(end);
  const at = (place) => {
    const [read, stands] = joints.findLast(([joint]) => joint <= place) ?? [0, 0];
    return stands + place - read;
  };
  return { text, at };
}

/**
 * Gallery HTML file `file` of the document at `from` moving to `to` (the same when it stays: another file moves), each static
 * relative reference of it (HTML_REFERENCES: a link, a picture, an embed's file…; no web address, data:, an anchor alone, a
 * path from the site's root) written for where it leads after the move (`moved(relative)`: movesOf's). Returns { text, changes:
 * [{ start, end, before, after, target, to }] } as relinkMarkdown does: `changes` empty when nothing needs writing again. Each
 * change is one attribute's value, quoted as it was: nothing else of the file changes (6.7). A value written without quotes that now
 * holds what none without may (a space) gets them (`after` with them, `address` without); in a srcset, where a space ends an address
 * and a comma a candidate, those are %-escaped (0.5.5: both were written broken before). A srcset is read as the HTML standard reads
 * one, and a style's url(…) in the quotes the attribute writes (&quot;): what a data: URL holds (its commas, quotes, url(…)) is no
 * address (0.5.5: a "../" was written into it before, the picture broken). `beyond(loose)`: whether a path out of the folder (from
 * its root, its leading ".."s kept: beyondRoots) leads into another registered folder, a reference to which is written for the document's new place too; none (the default) leaves every reference out of the folder as written.
 * `across(path, { css })` (relinkAcross's, a move across registered folders): what a reference becomes, by its path as read
 * (%-escapes and entities undone): { next (its new path's parts), target, to }, { href, target, to } (an address written whole:
 * a file: URL of another drive), or null (left as written); `moved` and `beyond` not asked then. `asLinks`: the addresses of a
 * Markdown file's piece of HTML within its folder (htmlWithin): one that starts with "/" asked about too, and what is new of one
 * %-escaped as a link's of the file is (a space, all that is not ASCII where the old one escaped that; an address that has a bare
 * space keeps to it), so that a file moved back has its bytes again.
 */
export function relinkHtml(file, { from, to = from, moved = () => null, beyond = null, across = null, asLinks = false } = {}) {
  const changes = [];
  const fromDir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const toDir = to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "";
  // One reference written `raw` (as the file has it, its entities and %-escapes) at [start, end) of the text: its path's part
  // written anew from where the document goes, the parts that stay as they were written, its query and fragment as they were
  // (the first review's low 6: never decoded and encoded again, so 100%25.png, a&amp;b.png, a bare space or 图片 stay so).
  // `css`: in a url(…); `sheet`: a <style>'s own text, which knows no character references (the recheck's low 10).
  const reference = (raw, start, { css = false, sheet = false, set = false, bare: unquoted = false, quote = "" } = {}) => {
    const plain = (part) => (sheet ? part : decodeEntities(part));
    const begins = plain(raw.trimStart().slice(0, 400)).trimStart();
    if (NO_PATH.test(begins) && !(asLinks && /^\/(?!\/)/.test(begins))) return;
    const put = (address, target, goes) => {
      if (address === raw) return;
      const quoted = unquoted && !css && /[\s"'=<>`]/.test(address);
      changes.push({ start, end: start + raw.length, before: raw, after: quoted ? `"${address.replace(/"/g, "&quot;")}"` : address, target, to: goes, ...(quoted ? { address } : {}) });
    };
    // (An address ends at ASCII white space alone, in a srcset and in a value without quotes: a U+3000 or a U+00A0 stays the letter it is.)
    const percent = (character) => (character > "\x7f" ? encodeURIComponent(character) : `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
    // What is new of an address, as its place in the file takes it. In a url(…) what may not stand there bare (white space of any kind too:
    // cssReferences ends an address at it) %-escaped, never behind a CSS backslash: the next move, the look for who names a file (mentionsOf)
    // and an export read a %-escape, and none of them the backslash (until 0.5.5 a second rename left the address behind).
    const written = (address) => {
      const escaped = css ? address.replace(/["'()<>\s\\]/g, percent) : set ? address.replace(/[ \t\n\f\r,<>]/g, percent) : address;
      return sheet ? escaped : escaped.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    };
    // Its query or fragment begins at the first "?" or "#" of the address as read: the "#" of a character reference is none (Tom&#39;s/图.png, as
    // a "'" is written here: until 0.5.5 such an address was left behind by the next move).
    const { text: asRead, at: standsAt } = sheet ? { text: raw, at: (place) => place } : readValue(raw);
    const cut = asRead.search(/[?#]/);
    const [bare, rest] = cut < 0 ? [raw, ""] : [raw.slice(0, standsAt(cut)), raw.slice(standsAt(cut))];
    if (!bare.trim()) return;
    const lead = /^\s*/.exec(bare)[0];
    const rawParts = bare.slice(lead.length).replace(/\s+$/, "").split("/");
    const read = (part) => {
      const words = plain(part);
      try {
        return decodeURIComponent(words);
      } catch {
        return words;
      }
    };
    const decoded = rawParts.map(read).join("/");
    let target = across ? null : joinPlain(fromDir, decoded);
    let goes;
    let next;
    if (across) {
      const decided = across(decoded, { css });
      if (!decided) return;
      if (decided.href !== undefined) {
        // Written whole (another drive's file: URL), its query and fragment as they were; what an attribute's text may not hold an entity.
        put(`${lead}${written(decided.href)}${rest}`, decided.target, decided.to);
        return;
      }
      ({ target, to: goes, next } = decided);
    } else if (target === null) {
      // Out of the folder: written for the document's new place when it leads into another registered folder (`beyond`).
      target = beyond && to !== from ? joinLoose(fromDir, decoded) : null;
      if (target === null || !beyond(target)) return;
      goes = target;
      if (joinLoose(toDir, decoded) === goes) return;
      next = relativeOut(toDir, goes).split("/");
    } else {
      goes = moved(target) ?? target;
      if (joinPlain(toDir, decoded) === goes) return; // still leads where it should
      next = relativeFrom(toDir, goes).split("/");
    }
    // The parts it ends in that are the same as before keep their writing; a part new to it (a "..", a folder's name) written
    // plainly, a "%", "?" or "#" in it escaped and what an attribute's text may not hold as an entity.
    const kept = [];
    for (let i = rawParts.length - 1, j = next.length - 1; i >= 0 && j >= 0 && read(rawParts[i]) === next[j]; i--, j--) kept.unshift(rawParts[i]);
    const wide = asLinks && ESCAPED_WIDE.test(bare);
    const spaces = asLinks && !/[ \t]/.test(bare.trim());
    const escaped = (part) => {
      if (wide) return encodeURIComponent(part);
      const whole = part.replace(/%/g, "%25").replace(/\?/g, "%3F").replace(/#/g, "%23");
      return spaces ? whole.replace(/[ \t]/g, percent) : whole;
    };
    // (A "'" stands as it is between a Markdown file's double quotes, as its writer has it there: moved back, the file has its bytes.)
    const own = (address) => (asLinks && !css && quote === '"' ? address.replace(/&#39;/g, "'") : address);
    const fresh = next.slice(0, next.length - kept.length).map((part) => own(written(escaped(part))));
    put(`${lead}${[...fresh, ...kept].join("/")}${rest}`, target, goes);
  };
  // An attribute's value as written: its text between its quotes (or unquoted), at its offset.
  const valueOf = (at) => {
    const source = file.slice(at.startOffset, at.endOffset);
    const equals = source.indexOf("=");
    if (equals < 0) return null;
    let from = equals + 1;
    while (/\s/.test(source[from] ?? "")) from++;
    const quote = source[from] === '"' || source[from] === "'" ? source[from] : "";
    const valueStart = from + (quote ? 1 : 0);
    const valueEnd = quote ? source.lastIndexOf(quote) : source.length;
    return { raw: source.slice(valueStart, valueEnd), start: at.startOffset + valueStart, bare: !quote, quote };
  };
  // A srcset's candidates (each its address, then its descriptors, a comma between), and CSS's url(…) in a style.
  const srcset = (raw, start, quote) => {
    const { text, at } = readValue(raw);
    for (const { url, start: place } of srcsetCandidates(text)) reference(raw.slice(at(place), at(place + url.length)), start + at(place), { set: true, quote });
  };
  const urls = (raw, start, { sheet = false, bare = false } = {}) => {
    const { text, at } = sheet ? { text: raw, at: (place) => place } : readValue(raw);
    for (const { indices } of text.matchAll(CSS_ADDRESSES)) {
      const [first, end] = indices[1] ?? indices[2] ?? indices[3];
      reference(raw.slice(at(first), at(end)), start + at(first), { css: true, sheet, bare });
    }
  };
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const loc = child.sourceCodeLocation;
      if (child.tagName && loc?.attrs) {
        for (const name of HTML_REFERENCES[child.tagName] ?? []) {
          const value = loc.attrs[name] ? valueOf(loc.attrs[name]) : null;
          if (value) reference(value.raw, value.start, { bare: value.bare, quote: value.quote });
        }
        if (loc.attrs.srcset && (child.tagName === "img" || child.tagName === "source")) {
          const value = valueOf(loc.attrs.srcset);
          if (value) srcset(value.raw, value.start, value.quote);
        }
        if (loc.attrs.style) {
          const value = valueOf(loc.attrs.style);
          if (value) urls(value.raw, value.start, { bare: value.bare });
        }
      }
      // A <style>'s own text: its url(…).
      if (child.tagName === "style") for (const text of child.childNodes ?? []) if (text.nodeName === "#text" && text.sourceCodeLocation) urls(file.slice(text.sourceCodeLocation.startOffset, text.sourceCodeLocation.endOffset), text.sourceCodeLocation.startOffset, { sheet: true });
      walk(child.tagName === "template" ? child.content : child);
    }
  };
  walk(parseHtml(file, { sourceCodeLocationInfo: true }));
  if (!changes.length) return { text: file, changes };
  let text = "";
  let at = 0;
  for (const change of changes.sort((a, b) => a.start - b.start)) {
    text += file.slice(at, change.start) + change.after;
    at = change.end;
  }
  return { text: text + file.slice(at), changes };
}
// `relative` (a path with "/" between its parts) read from folder `dir` of the folder ("" its root): a path of the folder, or
// null for one that leaves it.
function joinPlain(dir, relative) {
  const parts = dir ? dir.split("/") : [];
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}
// The path from folder `dir` to `target` (both of the folder), "/" between its parts.
function relativeFrom(dir, target) {
  const a = dir ? dir.split("/") : [];
  const b = target.split("/");
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}
// `relative` read from folder `dir` of the folder ("" its root) as joinPlain reads it, a path out of the folder kept: its leading
// ".."s, then the rest ("../家/笔记.md").
function joinLoose(dir, relative) {
  const parts = dir ? dir.split("/") : [];
  let up = 0;
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length) parts.pop();
      else up++;
    } else parts.push(part);
  }
  return [...Array(up).fill(".."), ...parts].join("/");
}
// The path from folder `dir` of the folder to `loose`, a path out of it (joinLoose's).
const relativeOut = (dir, loose) => [...(dir ? dir.split("/").map(() => "..") : []), ...loose.split("/")].join("/");
// A Markdown link's address (`address`, unescaped) of the document at `from` read as joinLoose reads a path: null for one read from
// the root, a web address or none.
function looseTarget(from, address) {
  const value = String(address ?? "").trim();
  if (!value || WEB.test(value) || value.startsWith("#")) return null;
  const written = value.split("#")[0].split("?")[0];
  if (!written || written.startsWith("/")) return null;
  let decoded = written;
  try {
    decoded = decodeURIComponent(written);
  } catch {}
  return joinLoose(parentOf(from), decoded.replaceAll("\\", "/"));
}

/**
 * `beyond` for a folder at `root` (absolute) of the other registered folders' roots `roots` (absolute): (loose) => whether that
 * path out of it (relative to `root`, its leading ".."s kept: "../家/笔记.md") lies in one of them; null for none. Names
 * compared as the file system compares them (`platform`: no case on Windows and macOS).
 */
export function beyondRoots(root, roots, { platform = process.platform } = {}) {
  const api = platform === "win32" ? path.win32 : path.posix;
  const fold = platform === "win32" || platform === "darwin";
  const key = (file) => {
    const normal = api.resolve(file);
    return fold ? normal.toLowerCase() : normal;
  };
  const own = key(root);
  const others = (roots ?? []).filter(Boolean).map(key).filter((each) => each !== own);
  if (!others.length) return null;
  return (loose) => {
    if (typeof loose !== "string" || !loose.startsWith("..")) return false;
    const file = key(api.join(root, ...loose.split("/")));
    return others.some((each) => file.startsWith(each.endsWith(api.sep) ? each : `${each}${api.sep}`));
  };
}

// ---------- a move across registered folders (052-across-links; docs/folders.md "Moved into another folder") ----------

// What a link leads to that is a page (a document: Markdown, HTML): what a move across folders writes for the new place. Anything
// else (a picture, a file) is copied along with what moves (moveAcross), never written across folders (Gallery shows no picture out
// of its document's folder).
const PAGE_FILE = /\.(?:md|markdown|html?)$/i;
// A heading's words as a Markdown link's fragment (as Obsidian writes one: a space %20; what Markdown reads otherwise escaped).
const fragmentWritten = (heading) => (heading ? `#${heading.replace(/[ ()<>\\\t]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)}` : "");

/**
 * File `file` (`format` "markdown" or "gallery-html"; a plain page read as a Gallery document's attributes, never written) whose
 * links a move across registered folders changes (052-across-links): the file at `was` ({ root, path }: its folder's root, absolute,
 * and its path there) going to `now` (another folder's, or `was` for one that stays), `moved(absolute)` where a file is after the
 * move (null: it stays), `roots` the registered folders' roots (the two among them). Every path is worked out from absolute ones
 * (`platform`'s path: win32 or posix): what a reference leads to as `read` reads it ({ dialect, docs, exists, named }: the folder of
 * `was` before the move, referencesTo's), where that is after the move, and the path to it from where the file is then:
 *   - one in the folder the file stands in after the move: written by that folder's rules (`write`: { dialect, docs } of it after
 *     the move; linkWritten, wikiWritten: a path from the root stays one, `./` and a bare name kept, its escapes as written);
 *   - a page of another registered folder: a relative path from the file's folder ("../乙库/计划.md#结论"), written as the old
 *     address was (<…>, %-escaped), its query and fragment kept; a wikilink, which reaches no other folder, written as a Markdown
 *     link ([[计划#结论|看这里]] → [看这里](../乙库/计划.md#结论), its words as Obsidian shows them); a Gallery document's file:
 *     URL where no relative path reaches it (another drive: references.mjs referenceHref);
 *   - a file that leaves for a folder that reads no wikilink (`write.dialect.wikilinks` false): each of its wikilinks a Markdown
 *     link, `[[#标题]]` too, and its embeds of a picture Markdown pictures (`![[图.png]]` → `![图.png](assets/图.png)`);
 *   - left as written, and counted (`left`): `props` a link of the front matter that would lead into another folder (and those
 *     relinkMarkdown keeps), `embeds` an embed of a note (`![[笔记]]`) that would, `pictures` a picture or a file of what moved that
 *     a file which stays names (Gallery shows none out of the folder), `drives` a page of another drive a Markdown file names;
 *   - a reference out of every registered folder, and one of a file that stays to what does not move: as written.
 * `only`: "pages" (the links to pages alone), "files" (the rest alone: what a batch writes as each item goes, its pages once all
 * have), null both. `found(absolute)`: whether a file that does not move is there (one that is not: its link left as written, as
 * it leads nowhere already, or to a file of that name where it goes). `html`: the attributes of a Markdown file's pieces of HTML too (what moves: its <img>s go along).
 * Returns relinkMarkdown's { text, changes, kept } with `left` (its kinds that are not 0), `wikis` (the wikilinks written as
 * Markdown links) and `away` (how many pages that stay in another folder it is written to lead to).
 */
export function relinkAcross(file, { format = "markdown", was, now = was, moved = () => null, roots = [], read = {}, write = read, only = null, html = false, found = () => true, platform = process.platform } = {}) {
  const api = platform === "win32" ? path.win32 : path.posix;
  const fold = platform === "win32" || platform === "darwin";
  const key = (place) => {
    const normal = api.resolve(place).normalize("NFC");
    return fold ? normal.toLowerCase() : normal;
  };
  const within = (root, place) => {
    const relative = api.relative(root, place);
    return relative === "" || (relative !== ".." && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative));
  };
  const fileOf = (place) => api.join(place.root, ...String(place.path).split("/").filter(Boolean));
  const wasDir = api.dirname(fileOf(was));
  const nowDir = api.dirname(fileOf(now));
  const stays = key(fileOf(was)) === key(fileOf(now));
  const everyRoot = [was.root, now.root, ...roots].filter(Boolean);
  const registered = (place) => everyRoot.some((root) => within(root, place));
  const posixOf = (relative) => relative.split(api.sep).join("/");
  const left = { props: 0, embeds: 0, pictures: 0, drives: 0 };
  let wikis = 0;
  const away = new Set(); // the pages that stay in another folder a link of it is written to (their keys)
  const writing = write.dialect ?? {};
  const wikiHere = Boolean(writing.wikilinks);
  const innerHere = typeof writing.inner === "string" ? writing.inner : "";

  // What a reference to `place` (absolute, read from where the file was) is after the move: null when nothing of it is written (the
  // file and it both stay; it leads out of every registered folder; not of `only`), else { dest, same } (`same`: in the folder the
  // file stands in after the move).
  const whither = (place, page) => {
    const goes = moved(place);
    if (stays && goes === null) return null;
    if (goes === null && !found(place)) return null; // it leads nowhere already (or to what is there under that name after the move)
    const dest = goes ?? place;
    if (!registered(dest)) return null;
    if ((only === "pages" && !page) || (only === "files" && page)) return null;
    return { dest, same: within(now.root, dest), stays: goes === null };
  };
  // An attribute's reference (relinkHtml's `across`; a Gallery document's, a Markdown file's piece of HTML).
  const htmlAcross = (decoded, { css = false } = {}) => {
    const parts = decoded.split("/").filter(Boolean);
    if (!parts.length) return null;
    const place = api.resolve(wasDir, ...parts);
    const page = PAGE_FILE.test(place);
    const at = whither(place, page);
    if (!at) return null;
    if (!page && !at.same) {
      if (stays) left.pictures++;
      return null;
    }
    if (key(api.resolve(nowDir, ...parts)) === key(at.dest)) return null; // still leads there
    const relative = api.relative(nowDir, at.dest);
    if (!relative || api.isAbsolute(relative)) {
      if (format !== "markdown" && page && !css) return { href: referenceHref(nowDir, at.dest, { pathApi: api }), target: decoded, to: at.dest };
      if (page) left.drives++;
      return null;
    }
    if (page && at.stays && !at.same) away.add(key(at.dest));
    return { next: relative.split(api.sep), target: decoded, to: posixOf(relative) };
  };
  // A wikilink or an embed written as a Markdown link or picture to `relative` (a path from the file's folder; "" itself).
  const linkOf = (reference, relative) => {
    const embed = reference.kind === "embed";
    const parts = wikiInside(reference.whole.source);
    if (!embed) wikis++;
    // A picture's words: none (`![](assets/图.png)`, as the plan writes it), or what it says that is no width (`![[图.png|200]]`'s 200
    // is a width Markdown has no place for).
    const alias = typeof parts.alias === "string" ? parts.alias.trim() : "";
    const words = embed ? (alias && !/^\d+(?:x\d+)?$/.test(alias) ? alias : "") : wikiLabel(parts);
    return { whole: reference.whole, after: `${embed ? "!" : ""}[${labelEscaped(words)}](${pathWritten(relative, { angle: false, encoded: false })}${embed ? "" : fragmentWritten(parts.heading)})`, to: relative };
  };
  // A reference read in the old folder, written by the rules of the one the file stands in after the move.
  const adjusted = (reference) => {
    const { outside: _, inner: __, ...rest } = reference;
    const mode = reference.outside ? "relative" : reference.mode === "vault" && !writing.obsidian ? "relative" : reference.mode;
    return { ...rest, ...(mode !== undefined ? { mode } : {}), ...(innerHere ? { inner: innerHere } : {}) };
  };
  const markdownAcross = (reference) => {
    if (reference.self) return !stays && !wikiHere && only !== "files" ? linkOf(reference, "") : null;
    const place = api.join(was.root, ...String(reference.target).split("/").filter(Boolean));
    const page = reference.wiki ? Boolean(reference.doc) : PAGE_FILE.test(reference.target);
    const at = whither(place, page);
    if (!at) return null;
    const there = at.same ? posixOf(api.relative(now.root, at.dest)) : null;
    const fromHere = () => posixOf(api.relative(nowDir, at.dest));
    if (reference.front) {
      if (at.same && wikiHere) return { reference: adjusted(reference), target: there };
      left.props++;
      return null;
    }
    if (!page) {
      if (!at.same) {
        if (stays) left.pictures++;
        return null;
      }
      return reference.wiki && !wikiHere ? linkOf(reference, fromHere()) : { reference: adjusted(reference), target: there };
    }
    if (reference.kind === "embed") {
      if (at.same && wikiHere) return { reference: adjusted(reference), target: there };
      left.embeds++;
      return null;
    }
    if (at.same) return reference.wiki && !wikiHere ? linkOf(reference, fromHere()) : { reference: adjusted(reference), target: there };
    const relative = api.relative(nowDir, at.dest);
    if (!relative || api.isAbsolute(relative)) {
      left.drives++;
      return null;
    }
    const posix = posixOf(relative);
    if (at.stays) away.add(key(at.dest));
    if (reference.wiki) return linkOf(reference, posix);
    if (reference.mode === "relative" || reference.mode === "dot") {
      const again = api.resolve(nowDir, ...escapesRead(addressParts(unescaped(reference.written)).path).split("/").filter(Boolean));
      if (key(again) === key(at.dest)) return null; // still leads there
    }
    let address = reference.mode === "dot" && !posix.startsWith("../") ? `./${posix}` : posix;
    if (reference.folder && !address.endsWith("/")) address += "/";
    return { written: pathWritten(address, { angle: reference.angle, encoded: reference.encoded }) + reference.tail, to: posix };
  };
  const counted = () => Object.fromEntries(Object.entries(left).filter(([, count]) => count > 0));
  if (format === "markdown") {
    const out = relinkMarkdown(file, {
      from: was.path, to: now.path, dialect: read.dialect ?? {}, docsBefore: read.docs ?? [], docsAfter: write.docs ?? read.docs ?? [], exists: read.exists ?? (() => false), named: read.named ?? null, html, platform,
      across: { reference: markdownAcross, html: htmlAcross, dialect: writing, beyond: beyondRoots(was.root, everyRoot, { platform }) },
    });
    left.props += out.kept.length;
    return { ...out, left: counted(), wikis, away: away.size };
  }
  const out = relinkHtml(String(file ?? ""), { from: was.path, to: now.path, across: htmlAcross });
  return { ...out, kept: [], left: counted(), wikis, away: away.size };
}

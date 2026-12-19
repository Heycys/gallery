import path from "node:path";
import { parse as parseHtml } from "parse5";
import { isScalar, isSeq, parseDocument, visit } from "yaml";
import { referencesIn } from "../formats/markdown/bounded.mjs";
import { pictureLineMoved } from "../formats/markdown/table-looks.mjs";
import { inVault, linkTarget, wikiTarget } from "./folder-links.mjs";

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
//   mentionsOf(names)                       (text, { html }) => whether a document's text may name one of the files `names`,
//                                           however its writer escaped the name: what is asked before a file is parsed
//   beyondRoots(root, roots)                what `beyond` the three take for a folder at `root` (3e): whether a path out of it
//                                           (its leading ".."s kept) leads into one of the other registered folders `roots`
//
// A relative link of a document that moves, to a path out of its folder that leads into another registered folder (`beyond`:
// a page block to a document there, a link to its Markdown, 3e of the unify plan), is written for where it leads from the new
// place too (3e's review: they broke as the document moved); one out of every registered folder is left as written.
//
// What a reference is (check.mjs referencesOf, on the format's own parse): a Markdown link or picture written inline
// (`[a](b.md)`, `![](assets/a.png)`), a reference's definition (`[x]: b.md`), and in a folder with Obsidian's dialect a
// wikilink or embed (`[[b]]`, `[[b#标题|别名]]`, `![[图.png]]`). Code, inline code and HTML are no references (a link in an
// HTML block is left as it is). Each is read as the folder's runtime reads it (folder-links.mjs): a Markdown link's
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
  const entries = list.map(({ from, to }) => ({ key: keyOf(from, platform), to: plainOf(to) })).filter((entry) => entry.key);
  return (relative) => {
    const key = keyOf(relative, platform);
    const plain = plainOf(relative);
    for (const entry of entries) {
      if (key === entry.key) return entry.to;
      if (key.startsWith(`${entry.key}/`)) return `${entry.to}/${plain.split("/").slice(entry.key.split("/").length).join("/")}`;
    }
    return null;
  };
}

// ---------- whether a text names a file at all ----------

const ESCAPED_RUN = /(?:%[0-9a-f]{2})+/gi;
// The %-escapes of `text` undone, each run of them by itself: one that is no UTF-8 (a character cut short, another encoding's
// bytes) stays as written, the others read all the same.
const escapesRead = (text) => text.replace(ESCAPED_RUN, (run) => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
});
/**
 * Whether a document's text may hold a reference to one of the files or folders named `names` (names alone, no path):
 * (text, { html }) => boolean, what a move or a delete asks before it parses a document (relinkMarkdown and relinkHtml then say
 * for sure: a name in a sentence is a yes here too). The text is looked at as written, and as those two read an address: a
 * Markdown file's backslash escapes undone, a Gallery document's (`html`) character references, then the %-escapes. Never a list of
 * the name's spellings: which of its characters are escaped is the writer's choice (Typora and Obsidian write
 * 屏幕截图%202026.png, the space alone; neither encodeURI's spelling nor the name itself). Compared as movesOf compares names, NFC
 * and in any case.
 */
export function mentionsOf(names) {
  const fold = (value) => value.normalize("NFC").toLowerCase();
  const keys = [...new Set(names.filter(Boolean).map(fold))];
  const held = (value) => {
    const folded = fold(value);
    return keys.some((key) => folded.includes(key));
  };
  return (text, { html = false } = {}) => {
    if (!keys.length) return false;
    if (held(text)) return true;
    const read = escapesRead(html ? decodeEntities(text) : unescaped(text));
    return read !== text && held(read);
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

// What a written address reads as: its backslash escapes and character references undone as CommonMark does (mdast's url),
// its %-escapes kept (linkTarget undoes them).
const unescaped = (written) => written.replace(/\\([!-/:-@[-`{-~])/g, "$1");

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
function referencesRead(file, { from, dialect = {}, docs = [], exists = () => false, beyond = null, named = null, html = false } = {}) {
  const text = String(file ?? "");
  const got = referencesIn(text, dialect, { html });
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
      if (read) found.push({ ...read, start: read.start + shift, end: read.end + shift });
      continue;
    }
    const place = reference.kind === "definition" ? definitionDestination(source) : inlineDestination(source);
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
 * writes a Gallery document's (a move across columns: an <img>'s picture copied along). In a vault (`dialect.obsidian`) a link's
 * or picture's text that was the old file's name or the old address's path follows (a change of its own, `label: true`), and the
 * links of the front matter are written in place (`front: true`) where reading the YAML again gives the same data but for them;
 * `kept`: [{ start, end, before, after, target, to, why }] those of the front matter that lead elsewhere now but are left as
 * written (`why`: "anchor", "tag", "shape" (not written as YAML reads it), "yaml" (the rewrite reads otherwise)). `labels`: null
 * (every text by that rule), or the places of the texts that may follow ([{ start, end }] of `file`): the other way of a move (its
 * 撤销, the file written since by someone else: folder-batch.mjs linksBack) gives where the texts the move changed stand now, so
 * that it puts those back and never changes one the reader wrote that happens to be the new name or path.
 */
export function relinkMarkdown(file, { from, to = from, moved = () => null, dialect = {}, docsBefore = [], docsAfter = null, exists = () => false, beyond = null, named = null, html = false, labels = null, platform = process.platform } = {}) {
  const text = String(file ?? "");
  const after = docsAfter ?? docsBefore.map((doc) => ({ ...doc, path: moved(doc.path) ?? doc.path }));
  const changes = [];
  const kept = [];
  const fronts = new Map(); // a front matter's context -> its links' changes, checked together below
  const embeds = new Map(); // an embed's target as written -> its change, of those written again (the note's lines follow them)
  const read = referencesRead(text, { from, dialect, docs: docsBefore, exists, beyond: to === from ? null : beyond, named, html });
  for (const reference of read.found) {
    if (reference.kind === "html") {
      for (const change of relinkHtml(reference.source, { from, to, moved }).changes) changes.push({ ...change, start: change.start + reference.start, end: change.end + reference.start });
      continue;
    }
    // A path out of the folder never moves with it.
    const target = reference.outside ? reference.target : moved(reference.target) ?? reference.target;
    // Nothing moved that it depends on: the file stays where it is and so does what it names.
    if (to === from && target === reference.target) continue;
    const written = reference.wiki ? wikiWritten(reference, { to, target, docs: after, platform }) : linkWritten(reference, { to, target, platform });
    if (written === null || written === reference.written) continue;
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
    const label = dialect.obsidian && reference.label && follows ? labelWritten(reference, written, target) : null;
    if (label !== null) changes.push({ start: reference.label.start, end: reference.label.end, before: reference.label.written, after: label, target: reference.target, to: target, label: true });
    changes.push(change);
    if (reference.wiki && reference.kind === "embed" && !embeds.has(reference.written)) embeds.set(reference.written, change);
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
  for (const [context, edits] of fronts) {
    const { written, left } = frontWritten(context, edits);
    for (const { front, ...change } of written) changes.push({ ...change, front: true });
    for (const { front, ...change } of left) kept.push({ ...change, why: "yaml" });
  }
  changes.sort((a, b) => a.start - b.start);
  kept.sort((a, b) => a.start - b.start);
  if (!changes.length) return { text, changes, kept };
  return { text: splicedText(text, changes), changes, kept };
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

/**
 * Gallery HTML file `file` of the document at `from` moving to `to` (the same when it stays: another file moves), each static
 * relative reference of it (HTML_REFERENCES: a link, a picture, an embed's file…; no web address, data:, an anchor alone, a
 * path from the site's root) written for where it leads after the move (`moved(relative)`: movesOf's). Returns { text, changes:
 * [{ start, end, before, after, target, to }] } as relinkMarkdown does: `changes` empty when nothing needs writing again. Each
 * change is one attribute's value, quoted as it was: nothing else of the file changes (6.7). `beyond(loose)`: whether a path out
 * of the folder (from its root, its leading ".."s kept: beyondRoots) leads into another registered folder, a reference to which
 * is written for the document's new place too; none (the default) leaves every reference out of the folder as written.
 */
export function relinkHtml(file, { from, to = from, moved = () => null, beyond = null } = {}) {
  const changes = [];
  const fromDir = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
  const toDir = to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "";
  // One reference written `raw` (as the file has it, its entities and %-escapes) at [start, end) of the text: its path's part
  // written anew from where the document goes, the parts that stay as they were written, its query and fragment as they were
  // (the first review's low 6: never decoded and encoded again, so 100%25.png, a&amp;b.png, a bare space or 图片 stay so).
  const reference = (raw, start, { css = false } = {}) => {
    const cut = raw.search(/[?#]/);
    const [bare, rest] = cut < 0 ? [raw, ""] : [raw.slice(0, cut), raw.slice(cut)];
    if (!bare.trim() || /^(?:[a-z][a-z0-9+.-]*:|\/|#|\?)/i.test(bare.trim())) return;
    const lead = /^\s*/.exec(bare)[0];
    const rawParts = bare.slice(lead.length).replace(/\s+$/, "").split("/");
    const read = (part) => {
      const text = css ? part : decodeEntities(part); // CSS's text knows no character references (the recheck's low 10)
      try {
        return decodeURIComponent(text);
      } catch {
        return text;
      }
    };
    const decoded = rawParts.map(read).join("/");
    let target = joinPlain(fromDir, decoded);
    let goes;
    let next;
    if (target === null) {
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
    const escaped = (part) => part.replace(/%/g, "%25").replace(/\?/g, "%3F").replace(/#/g, "%23");
    const fresh = next.slice(0, next.length - kept.length).map((part) => (css ? escaped(part).replace(/["'()\s\\]/g, (c) => `\\${c}`) : escaped(part).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")));
    const after = `${lead}${[...fresh, ...kept].join("/")}${rest}`;
    if (after !== raw) changes.push({ start, end: start + raw.length, before: raw, after, target, to: goes });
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
    return { raw: source.slice(valueStart, valueEnd), start: at.startOffset + valueStart };
  };
  // A srcset's candidates (each its address, then its descriptors, a comma between), and CSS's url(…) in a style.
  const srcset = (raw, start) => {
    const found = /(^|,)(\s*)([^\s,]+)/g;
    for (let match = found.exec(raw); match; match = found.exec(raw)) reference(match[3], start + match.index + match[1].length + match[2].length);
  };
  const urls = (raw, start) => {
    const found = /url\(\s*(["']?)([^"')]*)\1\s*\)/gi;
    for (let match = found.exec(raw); match; match = found.exec(raw)) reference(match[2], start + match.index + match[0].indexOf(match[2], 4), { css: true });
  };
  const walk = (node) => {
    for (const child of node.childNodes ?? []) {
      const loc = child.sourceCodeLocation;
      if (child.tagName && loc?.attrs) {
        for (const name of HTML_REFERENCES[child.tagName] ?? []) {
          const value = loc.attrs[name] ? valueOf(loc.attrs[name]) : null;
          if (value) reference(value.raw, value.start);
        }
        if (loc.attrs.srcset && (child.tagName === "img" || child.tagName === "source")) {
          const value = valueOf(loc.attrs.srcset);
          if (value) srcset(value.raw, value.start);
        }
        if (loc.attrs.style) {
          const value = valueOf(loc.attrs.style);
          if (value) urls(value.raw, value.start);
        }
      }
      // A <style>'s own text: its url(…).
      if (child.tagName === "style") for (const text of child.childNodes ?? []) if (text.nodeName === "#text" && text.sourceCodeLocation) urls(file.slice(text.sourceCodeLocation.startOffset, text.sourceCodeLocation.endOffset), text.sourceCodeLocation.startOffset);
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
// An attribute's text as a browser reads its character references (the common named ones, decimal and hex).
const decodeEntities = (value) => value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (written, dec, hex, name) => {
  if (name) return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()];
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : written; // past Unicode: no character, left as written
});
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

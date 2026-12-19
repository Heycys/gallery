import { createHash } from "node:crypto";
import path from "node:path";
import { applyTextPlan, unitsBetween } from "../../core/formats.mjs";
import { galleryInterpretation } from "../registry.mjs";
import { PARAGRAPH_NODES_MOST, PARAGRAPH_TEXTS_MOST, paragraphRun } from "./paragraph.mjs";
import { EDIT_MOST, ELEMENT_KINDS, REFUSALS as PAGE_REFUSALS, parsePage, readPage, selectDivergence, treeDifference } from "./projection.mjs";

// Writing a reader's edit of a plain web page's words back into its file (docs/folders.md "Plain HTML"): one text node's words, or the
// <title>'s, replaced where the file has them, and nothing else of the file changed by a byte. Pure (no disk): the plan it
// makes is the core's "units" plan (src/core/formats.mjs), which the DocumentService writes, held to the version it was made
// of (`base`) and to the page's reading (`interpretation`).
//
// An operation is what the edit bridge sends and the host checks (MF-5b): { op: "text", ordinal, before, after } (the text
// node `ordinal` of the projection's table: projection.mjs COUNTED) or { op: "title", before, after } (the page's first
// <title>). `before` the words the reader saw (the DOM's: entities decoded, line ends as LF), `after` the words to write.
// Nothing the frame says is trusted: no offset is taken from it; the page is read again (readPage, the projection's own
// reading of the same text), its text node found by the ordinal, held to `before`, and the range written is the one the
// file has for it. Then:
//   - the change is the part of the words that differs (unitsBetween: never half of a character beyond the BMP), written
//     where the file has that part: the character references elsewhere in the text node stay as written, one the change
//     touches (or one the new words would lengthen: &not followed by "in") refuses it (`entity`), but for one of an &, a < or
//     a > the change takes whole (&amp;, &lt;, &gt;, &#38;…: the escaping Gallery writes itself, so that 撤销 of new words
//     with an & or a < writes back; W3's review), which goes with the words it replaces; a bare & just before the change that
//     the new words would turn into a reference is written again with them;
//   - the new words escaped for where they go: & as &amp;, < as &lt; (a text's and a <title>'s rule alike: a <title> is
//     RCDATA, where references are read and nothing but </title ends it), each LF as the line ending the file has there
//     (the next one after the change, else the last before it, else LF; in a file of mixed endings never one that would
//     join a CR before it or an LF after it into one CRLF);
//   - the new text parsed again: its tree must be the old one with those words alone changed (projection.mjs
//     treeDifference: every element, attribute, text, comment, doctype and the document's mode), else nothing is planned
//     (`verify`: words typed into the white space of a <head> or a table, which the parser moves elsewhere; a formatting
//     element the parser made again emptied, which it then does not make; a letter typed right after a bare <).
// Refused before any of that (REFUSALS): the page's own reasons (projection.mjs: encoding, charset, large, interpretation,
// deep, costly, unstable), the text's (context, title, foreign, attributes, select, parser, markup), a format reading not settled yet
// (`unsure`: the caller's word, the runtime's record), an operation of another shape (`operation`), an ordinal the table
// has not (`ordinal`), words that are not the file's (`before`: the page saw another version), new words no HTML text
// keeps as typed (`text`: a NUL, a CR, half of a pair), no <title> to write into (`notitle`).
//
// A picture's or a link's address (MF-11): { op: "attribute", kind: "image" | "link", ordinal, before, after }, the src of the
// HTML <img> or the href of the HTML <a> `ordinal` of its kind in the projection's elements' tables (projection.mjs
// countedElements: the bridge's count), `before` held to the value the file has (its references decoded as an attribute's are),
// `after` an address of the kinds the kind takes (ADDRESSES: a link's a relative one, #…, http:, https:, mailto:, tel:; a
// picture's a relative one inside the page's folder, http:, https:; read as a browser reads an address: controls and spaces at
// its ends taken off, any case), written as editOf writes words: the part that differs, where the file has it, the references
// elsewhere in the value as written, one the change touches refused (`entity`), the value's own quotes kept (& and that quote
// escaped in the new part: &amp;, &quot; or &#39;), an unquoted value written again in double quotes (its references as they
// were), a bare attribute given ="…"; then the page parsed again and held to the old tree with that value alone changed (else
// `verify`). The element's own refusals are the table's (projection.mjs: foreign, select, attributes, parser, unaddressed,
// scripted, projected, srcset); the address's: `address` (empty, a control character, half of a pair, past ADDRESS_MOST), `scheme`
// (javascript:, vbscript:, data:, file: and any other kind), `outside` (a picture's relative address that leaves the folder
// the page is in, its root: a ".." past it, `depth` the folders between the root and the page; or one from the server's root, "/…").
//
// A paragraph's words in one write (./paragraph.mjs): { op: "paragraph",
// ordinal, signature, before: [words…], after: [words…], drop?: [places…] }, the run of texts paragraphOf gives (its texts through bold, links and
// line breaks), `ordinal` its first text's, `signature` its structure's (the tag names alone), `before` each text's words as
// the file has them and `after` each one's new words, one string a text, in order. Held to the paragraph the file has now:
// given whole (else `crowded`: more than PARAGRAPH_TEXTS_MOST texts, or PARAGRAPH_NODES_MOST texts and elements), starting at
// that ordinal, of that signature and that many texts (else `structure`), each text's words the file's (else `before`); then
// each text whose words change written as a text operation's are (editOf: the part that differs, the references around as
// written; that text's own refusals: its reason when it does not edit, `entity`, `text`), every one of them or none, and the
// page parsed again held to the old tree with those words alone changed (`verify`): one plan. A text emptied goes, its elements
// stay (as a text operation's). A plan names at most PARAGRAPH_TEXTS_MOST texts in all (its text operations and its
// paragraphs' texts; else `crowded`), a text once (else `operation`).
//
// A paragraph's inline elements whose words were all deleted, dropped with it (hi-put, for the reader's words changed where
// they stand: a <b>, an <a>, a <code> the reader emptied, a <br> the browser took out, gone from the page and from the file
// alike): `drop`, the places of those elements among the paragraph's elements in document order (the order of the signature's
// <tag>s, 0 the first), ascending, each once, PARAGRAPH_NODES_MOST at most (else `operation`). Each must be an element of the
// paragraph (a place past them: `structure`), one that held words (a text whose `before` is not ""; but a <br>, which has none:
// an anchor's target <a id>, an icon's <i>, an empty <span>, a <b> of a <br> alone are never dropped, hi-put's review),
// every text in it emptied in `after`, not inside another one dropped (the outer alone named), with tags of its own in the
// file where its tree has it: its start tag and its end tag (a <br> its tag alone) the parse's, within its parent's tags and
// between its siblings' places (a tag the parser made, an end tag left out, a </br>, a formatting element made again, a
// <table>'s foster child whose tags a sibling's place crosses, as the table's right after it: `structure`; one whose own bytes
// are its own, a foster text after it, is written, the tree's check its judge), and every byte between them its children's
// own, theirs alike (no token in it that is none of theirs: a stray </form> in a <b> is the form's end tag, and the form
// pointer a control after it is owned by; hi-put's review: `structure`), and none read otherwise by Chrome (after a <select>
// of the older rules: `select`). Each is written as its bytes gone, its start tag's first to its end
// tag's last, the character references in it with it (the element gone whole touches none of them), its texts named no edit
// of their own; the others' words as above; then the page parsed again held to the old tree with those elements taken out,
// those words changed and the texts side by side made one (`verify`). A paragraph that drops one must edit whole (each of its
// texts, else the first one's reason that does not). Without `drop` (or with none in it), a paragraph's write is as it was,
// byte for byte.

/** The reading a plan of a plain page carries (`interpretation`) and webInterpretation says of a text that is one. */
export const PLAIN_PAGE = "web-html";

/**
 * The web-html adapter's interpretationOf (src/core/formats.mjs: "null for a text not of the format"): PLAIN_PAGE for a text
 * that declares no Gallery format (registry.mjs galleryInterpretation, the hint the write port reads), null for one that
 * does. A units plan of planTextEdit carries PLAIN_PAGE, so the DocumentService refuses it once the file declares Gallery
 * HTML; a whole plan made with none (a restore, save()) is refused for a text that is no plain page, the same rule.
 */
export const webInterpretation = (text) => (galleryInterpretation(text) === null ? PLAIN_PAGE : null);

/** Why an operation is not planned. */
export const REFUSALS = Object.freeze({
  ...PAGE_REFUSALS,
  unsure: "the file's format is not settled yet (told by its first bytes alone): its words are not edited until it is",
  operation: "not an operation of a plain page (text, paragraph, title or attribute, with before and after), or one text edited twice in one",
  ordinal: "no text node with that ordinal in the page's projection",
  before: "the words are not the file's (the page was made of another version)",
  entity: "the edit touches a character reference (&nbsp;, &copy;, &#…) the file has there",
  text: "the new words hold what an HTML text cannot keep as typed (a NUL, a CR, half of a character beyond the BMP)",
  notitle: "the page has no <title> to write the title into",
  crowded: `more than ${PARAGRAPH_TEXTS_MOST} texts in one write, or a paragraph of more than ${PARAGRAPH_TEXTS_MOST} texts or ${PARAGRAPH_NODES_MOST} texts and elements (between its bold, links and line breaks): its words are edited a text at a time`,
  structure: "not the paragraph the edit was made of: it starts at another text, or its texts, bold, links and line breaks are not the ones the edit names; or an element it drops is none of it, held no words (but a line break), still holds words, is inside another it drops, or has no tags of its own in the file (or bytes in it that are not its own)",
  verify: "written, the page would read back otherwise than with these words alone changed",
  address: "the new address is empty, too long, or holds what no address keeps (a control character, a line break, half of a pair)",
  scheme: "an address of a kind Gallery does not write here (javascript:, vbscript:, data:, file: and the like): a link takes a relative one, #…, http:, https:, mailto: or tel:, a picture a relative one, http: or https:",
  outside: "a picture's relative address (or a link's, written from the live preview) that leads out of the folder (a .. past its root, one from the server's root, a Windows drive letter, an http: with no // after it that does): the picture would not be the folder's",
});

/** The most UTF-16 units of an address written (MF-11). */
export const ADDRESS_MOST = 8192;
/** The kinds of address each kind of element takes (MF-11); a relative address (no scheme) is taken by both. */
export const ADDRESSES = Object.freeze({ link: Object.freeze(["http", "https", "mailto", "tel"]), image: Object.freeze(["http", "https"]) });

/**
 * Why `address` is not one an element of kind `kind` ("image" | "link") takes (REFUSALS: address, scheme, outside), or null.
 * Read as a browser's URL parser reads it: C0 controls and spaces at its ends taken off (a control anywhere is refused as such),
 * its scheme the letters before its first ":" (any case) when nothing but a scheme's characters come first. A picture's relative
 * address is followed from the page's folder, `depth` folders below the folder's root: a ".." (or ".%2e", "%2e%2e", "\" for "/",
 * an encoded "/" too) that goes past the root, or one from the server's root ("/…" but "//…", a web address), is `outside`; so is
 * one that starts with a Windows drive letter ("C:", "C|": a page opened from the disk reads "C|/x.png" as file:///C:/x.png,
 * MF-11's review M2). "http:" or "https:" with no "//" after it is a relative address (the URL parser reads a scheme that is
 * the page's own so: "http:../x.png" on the preview's http page is "../x.png"), held as one. A link's relative address may lead
 * anywhere (a page beside the folder's, as the file is opened from the disk), but where `inside` (the live preview's 改链接,
 * hi-pick: the reader's link held to the folder the preview serves, a link it would show broken never written): held as a picture's.
 */
export function addressProblem(kind, address, depth = 0, { inside = kind === "image" } = {}) {
  if (typeof address !== "string" || !address.trim() || address.length > ADDRESS_MOST || !wellFormed(address)) return "address";
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(address)) return "address";
  const read = address.replace(/^ +| +$/g, "");
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(read);
  if (scheme && !ADDRESSES[kind].includes(scheme[1].toLowerCase())) return "scheme";
  if (!inside) return null;
  // http:… or https:… with no "//" (or "\\") after it: relative to a page of that scheme, followed as one.
  const relative = scheme ? read.slice(scheme[0].length) : read;
  if (/^[\\/][\\/]/.test(relative)) return null; // //host/…: a web address (of the page's own scheme when it has none)
  if (/^[\\/]/.test(relative)) return "outside";
  if (/^[A-Za-z][:|](?:$|[\\/?#])/.test(relative)) return "outside"; // a Windows drive letter (another drive, from the disk)
  const path = relative.replace(/[?#].*$/s, "").replace(/%2f|%5c/gi, "/");
  let level = Math.max(0, Number.isSafeInteger(depth) ? depth : 0);
  // Each part a folder deeper, "." none, ".." one up (as the URL parser takes the dot segments out): past the root, outside.
  for (const part of path.split(/[\\/]/)) {
    const dots = part.replace(/%2e/gi, ".");
    if (dots === ".") continue;
    level += dots === ".." ? -1 : 1;
    if (level < 0) return "outside";
  }
  return null;
}

/**
 * Whether `drop` is a paragraph operation's (above, hi-put): a list of places among a paragraph's elements, each a whole number
 * below PARAGRAPH_NODES_MOST, ascending, each once, PARAGRAPH_NODES_MOST of them at most (none: none dropped). The folder
 * runtime's route holds a write's body to it too.
 */
export function dropShaped(drop) {
  if (!Array.isArray(drop) || drop.length > PARAGRAPH_NODES_MOST) return false;
  for (let index = 0; index < drop.length; index++) {
    const place = drop[index];
    if (!Number.isSafeInteger(place) || place < 0 || place >= PARAGRAPH_NODES_MOST || (index > 0 && place <= drop[index - 1])) return false;
  }
  return true;
}

const encoder = new TextEncoder();
const digestOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);
const wellFormed = (text) => (typeof text.isWellFormed === "function" ? text.isWellFormed() : !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text));

// The place of `text` (the file's) where decoded place `place` of a text node's words is (its pieces: projection.mjs piecesOf),
// or null for one inside a character reference. An empty text (a <title></title>) is its range's start.
function sourceAt(text, pieces, range, place) {
  if (!pieces.some((piece) => piece.kind !== "dropped")) return place === 0 ? (pieces.at(-1)?.to ?? range.start) : null;
  for (const piece of pieces) {
    if (piece.kind === "dropped" || place > piece.at + piece.length) continue;
    if (piece.kind === "reference") return place === piece.at ? piece.from : place === piece.at + piece.length ? piece.to : null;
    let at = piece.from;
    for (let units = place - piece.at; units > 0; units--) at += text.charCodeAt(at) === 13 && text.charCodeAt(at + 1) === 10 ? 2 : 1;
    return at;
  }
  return null;
}

// The line ending the file has at place `at`: the next one, else the last before it, else LF.
function lineEndingAt(text, at) {
  const ahead = /\r\n|\r|\n/g;
  ahead.lastIndex = at;
  const next = ahead.exec(text);
  if (next) return next[0];
  for (let index = at - 1; index >= 0; index--) {
    const code = text.charCodeAt(index);
    if (code === 10) return text.charCodeAt(index - 1) === 13 ? "\r\n" : "\n";
    if (code === 13) return "\r";
  }
  return "\n";
}

const escapeWords = (words, eol) => words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, eol);
const LENGTHENS = /^[0-9A-Za-z;]/; // what, written right after a reference with no semicolon, the tokenizer would read on
const STARTS_REFERENCE = /^[0-9A-Za-z#]/; // what, written right after a bare &, would make it a reference
// The characters whose references a change may take whole: the escaping of a text's own (Gallery writes & and < so; > as some
// files do), never one the file chose for another character (&nbsp;, &copy;, &notin;…: written as a character, the file's bytes
// would read the same and look otherwise).
const ESCAPED = new Set(["&", "<", ">"]);

// The units edit that writes `after` over text entry `entry` (readPage's, its words `before`), or { reason }.
function editOf(text, entry, before, after) {
  const [change] = unitsBetween(before, after);
  let { start: from, end: to, text: words } = change;
  const { pieces, range } = entry;
  // A change inside a character reference, or over one: the reference is the file's, never written again by Gallery; but one
  // of an &, a < or a > the change takes whole goes with the words it replaces (W3's review: 撤销 of words Gallery escaped).
  const taken = (piece) => from <= piece.at && piece.at + piece.length <= to && ESCAPED.has(before.slice(piece.at, piece.at + piece.length));
  if (pieces.some((piece) => piece.kind === "reference" && (from === to ? piece.at < from && from < piece.at + piece.length : piece.at < to && piece.at + piece.length > from) && !taken(piece))) return { reason: "entity" };
  const end = sourceAt(text, pieces, range, to);
  if (end === null) return { reason: "entity" };
  // What the file has right after the place before the change, once written: the new words escaped, else what follows them.
  const following = (put) => (put ? escapeWords(put, "\n") : text.slice(end, end + 1));
  // A bare & just before, which what follows would make the start of a reference: written again with the words, escaped.
  const before1 = from > 0 ? pieces.find((piece) => piece.kind === "text" && from - 1 >= piece.at && from - 1 < piece.at + piece.length) : null;
  if (before1 && before[from - 1] === "&" && STARTS_REFERENCE.test(following(words))) {
    from -= 1;
    words = `&${words}`;
  }
  // A reference with no semicolon right before: what follows would be read as more of it (&not and "in" are ∉).
  const ending = pieces.find((piece) => piece.kind === "reference" && piece.at + piece.length === from);
  if (ending && !ending.source.endsWith(";") && LENGTHENS.test(following(words))) return { reason: "entity" };
  const start = sourceAt(text, pieces, range, from);
  if (start === null || end < start) return { reason: "entity" };
  let put = escapeWords(words, lineEndingAt(text, start));
  // A new line beside a line ending of the other kind (a file of mixed endings): never one CRLF made of a CR and an LF that
  // were two (the CR before it written as the file's CR, the LF after it as LF).
  if (put.startsWith("\n") && text.charCodeAt(start - 1) === 13) put = `\r${put.slice(1)}`;
  if (put.endsWith("\r") && text.charCodeAt(end) === 10) put = `${put.slice(0, -1)}\n`;
  return { edit: { start, end, text: put } };
}

// An address's words escaped for a value in quotes `quote` (MF-11): & as &amp;, that quote as &quot; or &#39;.
const escapeValue = (words, quote) => words.replace(/&/g, "&amp;").replace(quote === "'" ? /'/g : /"/g, quote === "'" ? "&#39;" : "&quot;");
// What, written right after a reference with no semicolon in an attribute's value, changes how it reads: a letter or digit, a
// semicolon, an "=" (there a named one followed by either is no reference at all).
const LENGTHENS_VALUE = /^[0-9A-Za-z;=]/;

// The units edit that writes `after` over the value of element entry `entry` (readPage's images or links, its value `before`),
// or { reason } (MF-11): editOf's rules in an attribute's value, its quotes kept, an unquoted one quoted, a bare one given one.
function attributeEditOf(text, entry, before, after) {
  const { place, pieces, range } = entry;
  // No value written (<img src>): ="…" after its name.
  if (place.quote === null) return { edit: { start: place.nameEnd, end: place.nameEnd, text: `="${escapeValue(after, '"')}"` } };
  const quote = place.quote || '"';
  const [change] = unitsBetween(before, after);
  let { start: from, end: to, text: words } = change;
  // A change that cuts into a character reference (starts or ends inside the words it reads as): refused. One the change takes
  // whole goes with the words it replaces (an address swapped for another, its &amp; with it), never written again otherwise.
  if (pieces.some((piece) => piece.kind === "reference" && ((piece.at < from && from < piece.at + piece.length) || (piece.at < to && to < piece.at + piece.length)))) return { reason: "entity" };
  const end = sourceAt(text, pieces, range, to);
  if (end === null) return { reason: "entity" };
  const following = (put) => (put ? escapeValue(put, quote) : end < place.to ? text.slice(end, end + 1) : "");
  const before1 = from > 0 ? pieces.find((piece) => piece.kind === "text" && from - 1 >= piece.at && from - 1 < piece.at + piece.length) : null;
  if (before1 && before[from - 1] === "&" && STARTS_REFERENCE.test(following(words))) {
    from -= 1;
    words = `&${words}`;
  }
  // A reference with no semicolon right before the change: whatever comes after it may change how it reads (in a value a named
  // one followed by a letter, a digit or "=" is none): refused, on the safe side, unless nothing comes after it and it ends the value.
  const ending = pieces.find((piece) => piece.kind === "reference" && piece.at + piece.length === from);
  if (ending && !ending.source.endsWith(";") && (LENGTHENS_VALUE.test(following(words)) || words !== "")) return { reason: "entity" };
  const start = sourceAt(text, pieces, range, from);
  if (start === null || end < start) return { reason: "entity" };
  const put = escapeValue(words, quote);
  if (place.quote) return { edit: { start, end, text: put } };
  // An unquoted value written again in double quotes: what it had around the change as written (a " in it, which an unquoted
  // value may hold, as &quot;), the change escaped for the quotes.
  const kept = (from_, to_) => text.slice(from_, to_).replace(/"/g, "&quot;");
  return { edit: { start: place.from, end: place.to, text: `"${kept(place.from, start)}${put}${kept(end, place.to)}"` } };
}

/**
 * The plan of operations `operations` (one, or a list of them on different texts) on page `input` (the confirmed version's
 * text, read strictly with its byte-order mark as U+FEFF, or its bytes), `settled` the caller's word that the file's format
 * is settled (its record's, told by reading the file, not by its first 8 KB). Returns the core's units plan { kind: "units",
 * base (the first 16 hex of the SHA-256 of the text: the DocumentService writes it into that text alone), edits: [{ start,
 * end, text }] (places of the text, in order; none when the words are the same), interpretation: PLAIN_PAGE } or { refused:
 * [{ block: null, unit (the ordinal, "title", "image:<ordinal>" or "link:<ordinal>", or null for the page), reason (a code of
 * REFUSALS), message }] }. `depth`: how many folders lie between the folder's root and the page (a picture's relative address
 * is held inside the root: addressProblem). Pure.
 */
export function planTextEdit(input, operations, { settled = false, depth = 0 } = {}) {
  const refuse = (reason, unit = null) => ({ refused: [{ block: null, unit, reason, message: REFUSALS[reason] }] });
  if (settled !== true) return refuse("unsure");
  const list = Array.isArray(operations) ? operations : [operations];
  // Each place of the list a string (by index: every() passes over a hole, which would then reach editOf as undefined).
  const words = (list) => {
    if (!Array.isArray(list) || list.length === 0) return false;
    for (let index = 0; index < list.length; index++) if (typeof list[index] !== "string") return false;
    return true;
  };
  const shaped = (each) => Boolean(each) && (each.op === "paragraph"
    ? typeof each.signature === "string" && words(each.before) && words(each.after) && each.before.length === each.after.length && (each.drop === undefined || dropShaped(each.drop))
    : (each.op === "text" || each.op === "title" || (each.op === "attribute" && Object.hasOwn(ELEMENT_KINDS, each.kind))) && typeof each.before === "string" && typeof each.after === "string");
  if (!list.length || !list.every(shaped)) return refuse("operation");
  // The texts a plan names, its paragraphs' with its texts': PARAGRAPH_TEXTS_MOST at most.
  if (list.reduce((sum, each) => sum + (each.op === "paragraph" ? each.before.length : each.op === "text" ? 1 : 0), 0) > PARAGRAPH_TEXTS_MOST) return refuse("crowded");
  const page = readPage(input);
  if (!page.ok) return refuse(page.reason);
  const { text } = page;
  const edits = [];
  const targets = [];
  const dropped = []; // the elements a paragraph operation drops (hi-put)
  const seen = new Set();
  for (const operation of list) {
    const attribute = operation.op === "attribute";
    const unit = operation.op === "title" ? "title" : attribute ? `${operation.kind}:${operation.ordinal}` : operation.ordinal;
    if (operation.op !== "title" && (!Number.isInteger(operation.ordinal) || operation.ordinal < 0)) return refuse("ordinal", attribute ? null : unit ?? null);
    if (operation.op === "paragraph") {
      const made = paragraphEdits(text, page, operation, seen);
      if (made.reason) return refuse(made.reason, made.unit);
      edits.push(...made.edits);
      targets.push(...made.targets);
      dropped.push(...made.dropped);
      continue;
    }
    if (seen.has(unit)) return refuse("operation", unit);
    seen.add(unit);
    const entry = operation.op === "title" ? page.title : attribute ? (operation.kind === "image" ? page.images : page.links)[operation.ordinal] : page.texts[unit];
    if (!entry) return refuse(operation.op === "title" ? "notitle" : "ordinal", unit);
    if (!entry.editable) return refuse(entry.reason, unit);
    if (operation.before !== entry.value) return refuse("before", unit);
    if (attribute) {
      const problem = addressProblem(operation.kind, operation.after, depth);
      if (problem) return refuse(problem, unit);
      if (operation.after === operation.before) continue;
      const made = attributeEditOf(text, entry, operation.before, operation.after);
      if (made.reason) return refuse(made.reason, unit);
      edits.push(made.edit);
      targets.push({ entry, after: operation.after, unit, attribute: true });
      continue;
    }
    if (!wellFormed(operation.after) || /[\0\r]/.test(operation.after)) return refuse("text", unit);
    if (operation.after === operation.before) continue;
    const made = editOf(text, entry, operation.before, operation.after);
    if (made.reason) return refuse(made.reason, unit);
    edits.push(made.edit);
    targets.push({ entry, after: operation.after, unit });
  }
  // In order (an insertion at the end of a text before an element dropped right after it: the same start, the shorter first).
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  if (edits.some((edit, index) => index > 0 && edits[index - 1].end > edit.start)) return refuse("operation");
  const plan = { kind: "units", base: digestOf(text), edits, interpretation: PLAIN_PAGE };
  if (!edits.length) return plan;
  const written = applyTextPlan(text, plan);
  if (encoder.encode(written).length > EDIT_MOST) return refuse("large");
  if (galleryInterpretation(written) !== null) return refuse("interpretation");
  if (differenceOf(page, written, targets, dropped) !== null) return refuse("verify", targets.length === 1 && !dropped.length ? targets[0].unit : null);
  return plan;
}

// The elements of run `nodes` (paragraphRun's) in document order, the signature's <tag>s: [{ node, from, to (the places of its
// texts among the run's: [from, to)), outer (the place of the element it is in, or -1) }].
function runElements(nodes) {
  const out = [];
  let texts = 0;
  const walk = (list, outer) => {
    for (const node of list) {
      if (node.nodeName === "#text") {
        texts += 1;
        continue;
      }
      const element = { node, from: texts, to: texts, outer };
      const place = out.push(element) - 1;
      walk(node.childNodes ?? [], place);
      element.to = texts;
    }
  };
  walk(nodes, -1);
  return out;
}

// The tags of HTML element `element` (a parse5 node): { startTag, endTag } (a <br> its tag both), or null where they are not the
// parse's own of it: a tag the parser made (an end tag left out, a <br> of a </br>), an element whose place is not from its
// start tag's first character to its end tag's last.
function tagsOf(element) {
  const location = element.sourceCodeLocation;
  const startTag = location?.startTag;
  const endTag = element.tagName === "br" ? startTag : location?.endTag;
  if (!startTag || !endTag || (element.tagName === "br" && location.endTag)) return null;
  if (location.startOffset !== startTag.startOffset || location.endOffset !== endTag.endOffset || endTag.endOffset <= startTag.startOffset) return null;
  return { startTag, endTag };
}

// What, in a text's bytes, is the start of a token that is no character (a tag, an end tag, a comment, a doctype; "</>" too):
// a text that holds one is two texts the parser joined across a token it took elsewhere or dropped.
const TOKEN = /<[A-Za-z/!?]/;

// Whether every byte between the tags `tags` (tagsOf's) of element `element` is its children's own, in order and nothing
// between them: each text's bytes no token (TOKEN), each element's its own tags and, between them, its children's alike (an
// element of a paragraph holds texts and inline elements alone). False for any token in it that is none of theirs (hi-put's
// review: a stray </form> in a <b> is the form's end tag to parse5 and the form element pointer's end to Chrome, whose
// controls after it would then be owned by the form; a </td> or a </sarcasm> the parser drops). `text` the page's text,
// `bom` where the parse's text starts in it.
function ownInside(element, tags, text, bom) {
  if (element.tagName === "br") return true; // its tag alone
  let at = tags.startTag.endOffset;
  for (const child of element.childNodes ?? []) {
    const place = child.sourceCodeLocation;
    if (!place || place.startOffset !== at) return false;
    if (child.nodeName === "#text") {
      if (TOKEN.test(text.slice(place.startOffset + bom, place.endOffset + bom))) return false;
    } else {
      const inner = typeof child.tagName === "string" ? tagsOf(child) : null;
      if (!inner || !ownInside(child, inner, text, bom)) return false;
    }
    at = place.endOffset;
  }
  return at === tags.endTag.startOffset;
}

// The place in the file of HTML element `element` of a paragraph, its start tag's first character to its end tag's last (a <br>
// its tag alone; places of the text `text`, `bom` where the parse's text starts in it), or null where the file has no bytes of
// its own of it where its tree has it: a tag the parser made (tagsOf), one before its parent's start tag ends or past its
// parent's end (a formatting element made again: its start tag the first one's), one across a sibling's place (a <table>'s
// foster child the table's start tag comes before: the table right after it; one followed by a foster text is its own, and
// written), a byte between its tags none of its children's own (ownInside: a stray end tag, a child placed outside it).
function ownPlace(element, text, bom) {
  const tags = tagsOf(element);
  if (!tags) return null;
  const from = tags.startTag.startOffset;
  const to = tags.endTag.endOffset;
  const parent = element.parentNode;
  const around = parent?.sourceCodeLocation;
  if (around?.startTag && from < around.startTag.endOffset) return null;
  if (around && to > (around.endTag ? around.endTag.startOffset : around.endOffset)) return null;
  const siblings = parent?.childNodes ?? [];
  const at = siblings.indexOf(element);
  for (let index = at - 1; index >= 0; index--) {
    const place = siblings[index].sourceCodeLocation;
    if (!place) continue;
    if (place.endOffset > from) return null;
    break;
  }
  for (let index = at + 1; index > 0 && index < siblings.length; index++) {
    const place = siblings[index].sourceCodeLocation;
    if (!place) continue;
    if (place.startOffset < to) return null;
    break;
  }
  if (!ownInside(element, tags, text, bom)) return null;
  return { start: from + bom, end: to + bom };
}

// The edits of paragraph operation `operation` on page `page` (readPage's, of text `text`), its texts added to `seen` (the
// ordinals the plan named before it): { edits, targets (differenceOf's), dropped (the elements it drops) } or { reason, unit }
// (above: "A paragraph's words", and its elements dropped).
function paragraphEdits(text, page, operation, seen) {
  const { ordinal, signature, before, after, drop = [] } = operation;
  const run = paragraphRun(page, ordinal);
  const found = run?.found;
  if (!found) return { reason: "ordinal", unit: ordinal };
  if (!found.whole) return { reason: found.cut === "crowded" ? "crowded" : "structure", unit: ordinal };
  if (found.ordinal !== ordinal || found.signature !== signature || found.texts.length !== before.length) return { reason: "structure", unit: ordinal };
  const rows = found.texts.map((each) => page.texts[each.ordinal]);
  for (const [index, row] of rows.entries()) {
    if (seen.has(row.ordinal)) return { reason: "operation", unit: row.ordinal };
    seen.add(row.ordinal);
    if (before[index] !== row.value) return { reason: "before", unit: row.ordinal };
  }
  // The elements it drops (hi-put): each of the paragraph, one that held words (but a <br>), emptied, the outer one alone, its
  // bytes its own where its tree has it (ownPlace); its texts no edit of their own (the element's bytes go whole).
  const edits = [];
  const dropped = [];
  const inside = new Set();
  if (drop.length) {
    if (!found.editable) {
      const blocked = rows.find((row) => !row.editable);
      return { reason: found.reason ?? "parser", unit: blocked?.ordinal ?? ordinal };
    }
    const elements = runElements(run.nodes);
    const named = new Set(drop);
    let selectFrom = null;
    for (const place of drop) {
      const element = elements[place];
      if (!element) return { reason: "structure", unit: ordinal };
      for (let outer = element.outer; outer >= 0; outer = elements[outer].outer) if (named.has(outer)) return { reason: "structure", unit: ordinal };
      for (let index = element.from; index < element.to; index++) if (after[index] !== "") return { reason: "structure", unit: rows[index].ordinal };
      // One that held words the reader emptied (a <br> has none): never an anchor's target, an icon, an empty <span>, a <b> of
      // a <br> alone, whose going no word of the reader's asked for (hi-put's review).
      if (element.node.tagName !== "br" && !before.slice(element.from, element.to).some((words) => words !== "")) return { reason: "structure", unit: ordinal };
      const placed = ownPlace(element.node, text, page.bom);
      if (!placed) return { reason: "structure", unit: ordinal };
      selectFrom ??= selectDivergence(page.document, text.slice(page.bom)) + page.bom;
      if (placed.start >= selectFrom) return { reason: "select", unit: ordinal };
      edits.push({ start: placed.start, end: placed.end, text: "" });
      dropped.push(element.node);
      for (let index = element.from; index < element.to; index++) inside.add(index);
    }
  }
  const targets = [];
  for (const [index, row] of rows.entries()) {
    if (after[index] === before[index] || inside.has(index)) continue;
    if (!row.editable) return { reason: row.reason ?? "parser", unit: row.ordinal };
    if (!wellFormed(after[index]) || /[\0\r]/.test(after[index])) return { reason: "text", unit: row.ordinal };
    const made = editOf(text, row, before[index], after[index]);
    if (made.reason) return { reason: made.reason, unit: row.ordinal };
    edits.push(made.edit);
    targets.push({ entry: row, after: after[index], unit: row.ordinal });
  }
  return { edits, targets, dropped };
}

/**
 * Where page `page` (readPage's) written as `written` reads back otherwise than with the words of `targets` ([{ entry, after }])
 * alone changed and the elements `dropped` taken out (hi-put: the texts that then stand side by side read as one, as a parser
 * reads them), or null when it does not (projection.mjs treeDifference). Changes `page`'s tree (its targets' words): a page
 * read for one plan.
 */
export function differenceOf(page, written, targets, dropped = []) {
  const bom = written.charCodeAt(0) === 0xfeff ? 1 : 0;
  if (bom !== page.bom) return "the byte-order mark";
  const parsed = parsePage(bom ? written.slice(1) : written);
  if (parsed.reason) return `written, the page is ${parsed.reason}`;
  const again = parsed.document;
  const gone = new Set(dropped);
  const joined = new Set(dropped.map((element) => element.parentNode)); // whose texts may now stand side by side
  const added = new Map(); // a <title> with no text yet -> its new one
  for (const { entry, after, attribute } of targets) {
    if (attribute) entry.attr.value = after; // a picture's or a link's address (MF-11)
    else if (!entry.node) added.set(entry.element, after === "" ? [] : [{ nodeName: "#text", value: after }]);
    else if (after === "") gone.add(entry.node);
    else entry.node.value = after;
  }
  const join = (list) => list.reduce((out, child) => {
    const last = out.at(-1);
    if (child.nodeName === "#text" && last?.nodeName === "#text") out[out.length - 1] = { nodeName: "#text", value: last.value + child.value };
    else out.push(child);
    return out;
  }, []);
  const children = (node) => {
    if (added.has(node)) return added.get(node);
    const list = gone.size ? (node.childNodes ?? []).filter((child) => !gone.has(child)) : node.childNodes ?? [];
    return joined.has(node) ? join(list) : list;
  };
  return treeDifference(page.document, again, { childrenOfA: children });
}

/**
 * The web-html FormatAdapter's planEdit (src/core/formats.mjs; the DocumentService's commit calls it): `ctx.source` the file
 * (a SourceHandle: its size checked first, then its text, strictly), `ctx.settled` (or the view's `settled`) whether its
 * format is settled; `operations` planTextEdit's (its depth the place's: depthOf). Resolves to planTextEdit's answer.
 */
export async function planEdit(ctx, operations) {
  const refuse = (reason) => ({ refused: [{ block: null, unit: null, reason, message: REFUSALS[reason] }] });
  const source = ctx?.source;
  if (!source || typeof source.text !== "function") return refuse("operation");
  if (Number(source.size) > EDIT_MOST) return refuse("large");
  let text;
  try {
    text = await source.text();
  } catch {
    return refuse("encoding");
  }
  return planTextEdit(text, operations, { settled: ctx.settled === true || ctx.view?.settled === true, depth: depthOf(ctx.place) });
}

/**
 * How many folders lie between the root of the folder of DocumentPlace `place` and the page (MF-11: a picture's relative address
 * is held inside that root, addressProblem): its relativePath's, else its baseDir's from its resourceRoot; 0 where neither says.
 */
export function depthOf(place) {
  if (!place || typeof place !== "object") return 0;
  if (typeof place.relativePath === "string") return Math.max(0, place.relativePath.split(/[\\/]/).filter(Boolean).length - 1);
  if (typeof place.baseDir !== "string" || typeof place.resourceRoot !== "string") return 0;
  const inner = path.relative(place.resourceRoot, place.baseDir);
  if (!inner) return 0;
  const parts = inner.split(/[\\/]/).filter(Boolean);
  return parts.includes("..") || path.isAbsolute(inner) ? 0 : parts.length;
}

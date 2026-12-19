import { identityParts } from "../../core/documents/identity.mjs";
import { HEAD_READ_MOST, guardedParse, headCut } from "../../shared/guarded-parse.mjs";

// A Gallery document's properties (docs/folders.md "The properties"): what a Markdown file keeps in its front matter, kept in
// its head as one script that is data, never run (its type is no script's), its words the front matter's source between the two
// fences, byte for byte (YAML's comments, quotes, anchors and the order of its keys all kept, so that the way back to Markdown
// is the same bytes):
//
//   <head>  …
//           <meta name="description" content="…">
//           <script type="application/yaml" data-gallery-properties>
//   status: 进行中
//   tags: [gallery, markdown]
//           </script>
//
// TOML's type is application/toml. One in a head (a second one is gallery check's to say). The script's words are its source
// with a line break after the start tag and a line break (and the blanks of the end tag's line) before the end tag: what the
// two fences stood on in Markdown, never part of the source. In the head because the properties are the document's own
// facts, as its description and its author's look are: no block of its body, which the editor's blocks, commits, pulls and
// annotations never reach.
//
// Three words a source cannot hold, refused before they are written (a front matter that has one is not brought over): "</script"
// in any case ends the element early; "<!--" puts the parser in the script's escaped state, where a "<script" after it makes the
// next "</script>" no end, the rest of the head swallowed; "</head" and "<body", which end the head as the identity of a document
// reads it (src/core/documents/identity.mjs reads up to the first of them, without knowing it stands in a script: its metas and
// <title> after the script would be lost to it).
//
// Pure: no disk, no editor. Read as identityParts reads a head (a parse tree of its head alone, held to guarded-parse's bounds):
// a "<script" in a comment, in another script or in a <template> is none. Writing is one splice of the text, every other byte
// of it as it was.

/** The attribute that marks the head's properties script. */
export const PROPERTIES_ATTRIBUTE = "data-gallery-properties";
/** The type each kind of properties is written with. */
export const PROPERTIES_TYPES = Object.freeze({ yaml: "application/yaml", toml: "application/toml" });
// The types read as each kind (what an Agent may write by hand too), in lower case.
const KIND_OF_TYPE = new Map([
  ["application/yaml", "yaml"], ["text/yaml", "yaml"], ["application/x-yaml", "yaml"], ["text/x-yaml", "yaml"],
  ["application/toml", "toml"], ["text/toml", "toml"], ["application/x-toml", "toml"],
]);
const kindOfType = (type) => KIND_OF_TYPE.get(String(type ?? "").trim().toLowerCase()) ?? null;

const HTML_NS = "http://www.w3.org/1999/xhtml";
const attrOf = (node, name) => node?.attrs?.find((entry) => entry.name === name)?.value ?? null;
// The line ending of `text` (CRLF where it has more of them than bare LF), and the blanks a line starting at `at` opens with
// (index.mjs headSplices' own: a meta it adds and this script written alike).
const eolOf = (text) => ((text.match(/\r\n/g) ?? []).length > (text.match(/(?<!\r)\n/g) ?? []).length / 2 ? "\r\n" : "\n");
const lineStart = (text, at) => Math.max(text.lastIndexOf("\n", at - 1), text.lastIndexOf("\r", at - 1)) + 1;
const indentAt = (text, at) => /^[ \t]*/.exec(text.slice(lineStart(text, at)))[0];

/**
 * Why `inner` cannot be a properties script's source, or null when it can: "inner" (no string), "script-end" ("</script", any
 * case), "comment" ("<!--"), "head-end" ("</head" or "<body", any case). The order is the one each is looked for in.
 */
export function propertiesRefusal(inner) {
  if (typeof inner !== "string") return "inner";
  if (/<\/script/i.test(inner)) return "script-end";
  if (inner.includes("<!--")) return "comment";
  if (/<\/head|<body/i.test(inner)) return "head-end";
  return null;
}

// A script's words split as written: `lead` (one line break after the start tag, or ""), `inner` (the source), `tail` (the
// last line break before the end tag and the blanks after it, or the blanks alone where the source is empty, or "").
function splitContent(content) {
  const lead = /^(?:\r\n|\n|\r)/.exec(content)?.[0] ?? "";
  const rest = content.slice(lead.length);
  if (/^[ \t]*$/.test(rest)) return { lead, inner: "", tail: rest };
  const tail = /(?:\r\n|\n|\r)[ \t]*$/.exec(rest)?.[0] ?? "";
  return { lead, inner: rest.slice(0, rest.length - tail.length), tail };
}

/**
 * The properties script of `kind` ("yaml" or "toml") whose source is `inner` (the front matter's lines between its fences, with
 * the line endings between them and none after the last: "status: 进行中\ntags: [a]"; "" for none), its start tag on the line it
 * is put on: `<script type="application/yaml" data-gallery-properties>`, a line break, the source, a line break and `indent`
 * (the blanks of the start tag's line, so that the end tag stands under it), `</script>` (the source "": a line break and
 * `indent` alone). `eol`: its line breaks (the file's). Returns { script } or { refused }: "kind" (neither yaml nor toml), or
 * propertiesRefusal's reason.
 */
export function propertiesScript(kind, inner, { eol = "\n", indent = "" } = {}) {
  if (!Object.hasOwn(PROPERTIES_TYPES, kind)) return { refused: "kind" };
  const refused = propertiesRefusal(inner);
  if (refused) return { refused };
  const words = inner === "" ? `${eol}${indent}` : `${eol}${inner}${eol}${indent}`;
  return { script: `<script type="${PROPERTIES_TYPES[kind]}" ${PROPERTIES_ATTRIBUTE}>${words}</script>` };
}

/**
 * The properties of `text` (a Gallery document's whole text, its BOM and all), read from the scripts with
 * data-gallery-properties that are children of its real <head> (the head as identityParts reads it). null for none; else the
 * first one's:
 *   kind      "yaml" | "toml" by its type (application/yaml, text/yaml, application/x-yaml, text/x-yaml; application/toml,
 *             text/toml, application/x-toml, in any case), null for another type or none (its words then no properties)
 *   type      its type attribute as written (decoded), or null
 *   inner     its source: its words less one line break after the start tag and the last line break (with the blanks after
 *             it) before the end tag, byte for byte as written; null where it has no end tag in its head (a head cut short
 *             inside it: "</head" or "<body" in its words)
 *   typeRange { start, end } of its type attribute as written, or null for none
 *   start, end            the element, its start tag's first character to its end tag's last (end: where its head is read to
 *                         without one)
 *   contentStart, contentEnd   its words (between the tags)
 *   innerStart, innerEnd       `inner`'s
 *   count     how many scripts with data-gallery-properties its head has (more than 1: the first is the one read and written)
 * Offsets are of `text` (a BOM counted).
 */
export function propertiesOf(text) {
  const source = String(text ?? "");
  const bom = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const body = bom ? source.slice(1) : source;
  const cut = headCut(body);
  if (cut > HEAD_READ_MOST) return null;
  const tree = guardedParse(body.slice(0, cut), { sourceCodeLocationInfo: true }, { onPop: (element, stop) => element.tagName === "head" && element.namespaceURI === HTML_NS && stop() }).document;
  const html = tree?.childNodes?.find((node) => node.tagName === "html") ?? null;
  const head = html?.childNodes?.find((node) => node.tagName === "head") ?? null;
  const scripts = (head?.childNodes ?? []).filter((node) => node.tagName === "script" && node.namespaceURI === HTML_NS && node.attrs?.some((entry) => entry.name === PROPERTIES_ATTRIBUTE) && node.sourceCodeLocation?.startTag);
  if (!scripts.length) return null;
  const [first] = scripts;
  const where = first.sourceCodeLocation;
  const type = attrOf(first, "type");
  const typeAt = where.startTag.attrs?.type ?? null;
  const facts = { kind: kindOfType(type), type, typeRange: typeAt ? { start: typeAt.startOffset + bom, end: typeAt.endOffset + bom } : null, start: where.startTag.startOffset + bom, contentStart: where.startTag.endOffset + bom, count: scripts.length };
  // No end tag where the head is read to: its words run to there (the head cut short inside it).
  if (!where.endTag) return { ...facts, inner: null, end: cut + bom, contentEnd: cut + bom, innerStart: facts.contentStart, innerEnd: cut + bom };
  const contentEnd = where.endTag.startOffset + bom;
  const { lead, inner, tail } = splitContent(source.slice(facts.contentStart, contentEnd));
  return { ...facts, inner, end: where.endTag.endOffset + bom, contentEnd, innerStart: facts.contentStart + lead.length, innerEnd: contentEnd - tail.length };
}

// What a head says that a properties script written into it must leave as it was: its metas' names and contents, and its title.
const headFacts = (text) => {
  const parts = identityParts(text);
  return JSON.stringify([parts.metas.map((meta) => [meta.name, meta.content, meta.charset]), parts.title, Boolean(parts.head)]);
};
const spliced = (text, splices) => {
  let out = "";
  let at = 0;
  for (const { start, end, text: put } of splices) {
    out += text.slice(at, start) + put;
    at = end;
  }
  return out + text.slice(at);
};

/**
 * `text` (a Gallery document's whole text) with its properties' source `inner` of `kind` ("yaml" | "toml") written into its
 * head, one place of it, every other byte as it was:
 *   - a head with a properties script: its source replaced, the line break after its start tag and the line of its end tag
 *     kept as written (where they would read back otherwise, as a source that starts or ends with a line break written where
 *     the script had none, its words made the way propertiesScript makes them); its type made the kind's where it is another;
 *   - a head without one: the script on a line of its own after <meta name="description"> (else after the head's last meta,
 *     else after <head>), in the file's line ending, with the blanks that line opens with;
 *   - `inner` null: the script taken away; where it is the first on its line, with the line break before it and the blanks
 *     around it (a script added here and taken away leaves the text it was added to).
 * A head with more than one properties script: the first one's written (the one propertiesOf reads).
 * Returns { text, splices ([{ start, end, text }] of the text given, in order: [] where nothing changed) } or { refused }:
 * "kind", propertiesRefusal's reasons, "type" (its script's type is neither kind's: its words are not read as properties),
 * "unclosed" (its script has no end tag in its head), "head" (no head to write into: none written and no meta), "verify" (the
 * text written would not read back as the properties given, or its head's metas or title would read otherwise: nothing
 * written).
 */
export function writePropertiesInto(text, kind, inner) {
  const source = String(text ?? "");
  if (!Object.hasOwn(PROPERTIES_TYPES, kind)) return { refused: "kind" };
  if (inner !== null) {
    const refused = propertiesRefusal(inner);
    if (refused) return { refused };
  }
  const found = propertiesOf(source);
  if (found && found.kind === null) return { refused: "type" };
  if (found && found.inner === null) return { refused: "unclosed" };
  const splices = [];
  if (inner === null) {
    if (!found) return { text: source, splices: [] };
    // First on its line (blanks alone before it, after a line break): from that line break to its end, with the blanks after it
    // (the line break and blanks an insert put before it, the line it stood on); else the element alone.
    const from = lineStart(source, found.start);
    const after = /^[ \t]*/.exec(source.slice(found.end))[0];
    if (from > 0 && /^[ \t]*$/.test(source.slice(from, found.start))) {
      const before = source[from - 1] === "\n" && source[from - 2] === "\r" ? 2 : 1;
      splices.push({ start: from - before, end: found.end + after.length, text: "" });
    } else splices.push({ start: found.start, end: found.end, text: "" });
  } else if (found) {
    if (found.kind === kind && found.inner === inner) return { text: source, splices: [] };
    // Another kind: its type attribute made the kind's (a script of neither kind was refused above, so it has one).
    if (found.kind !== kind) splices.push({ start: found.typeRange.start, end: found.typeRange.end, text: `type="${PROPERTIES_TYPES[kind]}"` });
    const content = source.slice(found.contentStart, found.contentEnd);
    const { lead, tail } = splitContent(content);
    const kept = splitContent(lead + inner + tail);
    if (kept.inner === inner && kept.lead === lead && kept.tail === tail) splices.push({ start: found.innerStart, end: found.innerEnd, text: inner });
    else {
      const eol = /^(?:\r\n|\n|\r)/.exec(lead + tail)?.[0] ?? /(?:\r\n|\n|\r)/.exec(tail)?.[0] ?? eolOf(source);
      const indent = indentAt(source, found.start);
      splices.push({ start: found.contentStart, end: found.contentEnd, text: inner === "" ? `${eol}${indent}` : `${eol}${inner}${eol}${indent}` });
    }
  } else {
    const parts = identityParts(source);
    const anchor = parts.metas.find((meta) => meta.name === "description") ?? parts.metas.at(-1) ?? null;
    const insertAt = anchor ? anchor.end : parts.head ? parts.head.end : null;
    if (insertAt === null) return { refused: "head" };
    const eol = eolOf(source);
    const indent = indentAt(source, anchor ? anchor.start : parts.head.start);
    const made = propertiesScript(kind, inner, { eol, indent });
    if (made.refused) return made;
    splices.push({ start: insertAt, end: insertAt, text: `${eol}${indent}${made.script}` });
  }
  splices.sort((a, b) => a.start - b.start || a.end - b.end);
  const next = spliced(source, splices);
  // The check: the properties read back as given (or none), as many scripts as there were (one more where none was), and the
  // head's metas and title as they were.
  const again = propertiesOf(next);
  if (inner === null) {
    if ((again?.count ?? 0) !== found.count - 1) return { refused: "verify" };
  } else if (!again || again.kind !== kind || again.inner !== inner || again.count !== (found ? found.count : 1)) return { refused: "verify" };
  if (headFacts(next) !== headFacts(source)) return { refused: "verify" };
  return { text: next, splices };
}

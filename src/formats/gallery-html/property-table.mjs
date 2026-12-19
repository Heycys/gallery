import { parseDocument } from "yaml";
import { unescapeText } from "../../shared/escape.mjs";
import { isTitle, linkModel } from "../../shared/front-matter.mjs";
import { frontLines, readFrontMatter, tomlData } from "../markdown/front-matter.mjs";
import { frontData } from "../markdown/front-matter-write.mjs";
import { hashText, lineEnding } from "../markdown/parse.mjs";
import { editProperties } from "../markdown/properties.mjs";
import { frontBarOf } from "../markdown/render.mjs";
import { propertiesOf, writePropertiesInto } from "./properties.mjs";

// A Gallery document's properties as its page shows and changes them (docs/folders.md "The properties"): the very bar, model
// and property table a Markdown file's page has (src/formats/markdown/render.mjs frontBar, src/editor/page/front-bar/), drawn of
// the script in its head (./properties.mjs) and written back there alone.
//
// The table knows a front matter, fences and all; a Gallery document's is the one its script's source would be in Markdown:
// `---`, a line break, its source, a line break, `---` (TOML's `+++`), in the source's own line ending (the file's where the
// source is one line). Its hash (src/formats/markdown/parse.mjs hashText) is what the page sends with each change, as a
// Markdown page sends its front matter's. A change is made on that front matter by the Markdown file's own writer
// (src/formats/markdown/properties.mjs editProperties: the change written into its lines alone, then checked), and its lines
// between the fences written into the script (./properties.mjs writePropertiesInto: the head's one place, every other byte of
// the file as it was, read back). The first property writes the script; the last one deleted takes it away. Pure.

const FENCES = { yaml: "---", toml: "+++" };
const kindOfFront = (source) => (source.startsWith("+++") ? "toml" : "yaml");

/**
 * The properties of Gallery document `text` as the property table knows them: null for none; else { kind, type, count, found
 * (./properties.mjs propertiesOf's), eol, source (the front matter they would be in Markdown, fences and all: null where they
 * cannot be read, a type of neither kind or a head cut short inside the script), inner (its source), hash (of `source`) }.
 */
export function frontOfGallery(text) {
  const found = propertiesOf(text);
  if (!found) return null;
  const { kind, inner } = found;
  if (kind === null || inner === null) return { kind, type: found.type, count: found.count, found, eol: null, source: null, inner, hash: null };
  const eol = /\r\n|\n|\r/.test(inner) ? lineEnding(inner) : lineEnding(String(text));
  const fence = FENCES[kind];
  const source = inner === "" ? `${fence}${eol}${fence}` : `${fence}${eol}${inner}${eol}${fence}`;
  return { kind, type: found.type, count: found.count, found, eol, source, inner, hash: hashText(source) };
}

// The model of a front matter's source (fences and all), linked; the empty one (hash "") of none.
const modelOf = (front) => linkModel(front?.source ? readFrontMatter(front.kind, front.inner, front.hash) : { kind: "yaml", hash: "", locked: "", addAt: 0, rows: [] });

/**
 * One change of the property table (`op`: front-matter-write.mjs writeProperty's with the `hash` of the front matter the page
 * drew from, or a step of its undo: { op: "restore", hash, from, to }, sources fences and all) written into Gallery document
 * `text`. Returns editProperties' answer ({ file, model, change, made, front: { before, after } }, `front`'s sources the ones
 * frontOfGallery reads of the text before and after it, "" for none) and `splices` (of `text`: [] where nothing changed), or
 * { refused }: editProperties' reasons (changed, readonly, missing, duplicate, empty, referenced, op, verify, clash), "type"
 * (its script's type is neither kind's), "unclosed" (its head cut short inside it), and writePropertiesInto's (script-end,
 * comment, head-end: words a script cannot hold; head; verify). `trusted`: a review's baseline taking the reader's change
 * (editProperties': three ways, whatever its hash).
 */
export function editGalleryProperties(text, op, { trusted = false } = {}) {
  const file = String(text);
  const front = frontOfGallery(file);
  if (front && front.kind === null) return { refused: "type" };
  if (front && front.inner === null) return { refused: "unclosed" };
  // The front matter alone (a line ending after it, as a file's), or, for none, a file of no front matter in the text's line ending.
  const virtual = front ? `${front.source}${front.eol}` : lineEnding(file);
  const out = editProperties(virtual, op, { trusted });
  if (out.refused) return out;
  const after = out.front.after;
  const before = front?.source ?? "";
  if (after === before) return { file, model: modelOf(front), change: out.change, made: out.made ?? null, front: { before, after: before }, splices: [] };
  const kind = after ? kindOfFront(after) : front.kind;
  const written = writePropertiesInto(file, kind, after ? frontLines(after).innerText() : null);
  if (written.refused) return { refused: written.refused };
  // The front matter as the text written reads it (the one the page's next change names by its hash).
  const now = frontOfGallery(written.text);
  return { file: written.text, model: modelOf(now), change: out.change, made: out.made ?? null, front: { before, after: now?.source ?? "" }, splices: written.splices };
}

/** The bar of Gallery document `text`'s properties under its big title (render.mjs frontBar's: its HTML), "" for none (or none read). */
export function galleryPropertiesBar(text) {
  const front = frontOfGallery(text);
  return front?.source ? frontBarOf(front.kind, front.source, front.inner) : "";
}

// The big title's h1 (its start tag), the first of the page: a Gallery document's header's.
const TITLE_TAG = /<h1\b[^>]*?\bclass\s*=\s*(["'])(?:(?!\1)[\s\S])*?\bdoc-title\b(?:(?!\1)[\s\S])*?\1[^>]*>/i;

// The words of the big title of Gallery document `text` (its h1's text, its inline markup off, its entities read, its white space
// folded), or null where it has none.
function bigTitleOf(text) {
  const open = TITLE_TAG.exec(text);
  const close = open && /<\/h1\s*>/i.exec(text.slice(open.index + open[0].length));
  if (!close) return null;
  const inner = text.slice(open.index + open[0].length, open.index + open[0].length + close.index);
  return unescapeText(inner.replace(/<[^>]*>/g, "")).replace(/&nbsp;|&#160;|\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * `html` (a Gallery document's page, or its offline copy) with the bar of its properties (`bar`: galleryPropertiesBar's of its
 * own text unless given) right after its big title, as a Markdown file's view has it: drawn where it is served, never written
 * into the file. As it was where it has none, already has a bar, or no big title.
 */
export function withPropertiesBar(html, bar = null) {
  const shown = bar ?? (String(html).includes("data-gallery-properties") ? galleryPropertiesBar(html) : "");
  if (!shown || html.includes('<div class="doc-md-front"')) return html;
  const open = TITLE_TAG.exec(html);
  if (!open) return html;
  const close = /<\/h1\s*>/i.exec(html.slice(open.index + open[0].length));
  if (!close) return html;
  const at = open.index + open[0].length + close.index + close[0].length;
  return html.slice(0, at) + shown + html.slice(at);
}

/**
 * Gallery document `text` (its page's view, or its file) with the value of its properties' `title` made `title.to`, where the
 * big title was `title.from` and the value was that too (the page's commit renaming it: one text, one change, the file's two
 * places alike); as it was where it has no such title, a value of another, or it cannot be written so (editGalleryProperties'
 * refusal). `title`: { from, to }, the words of the big title before and after (whitespace folded).
 */
export function retitledProperties(text, title) {
  const { from, to } = title ?? {};
  if (typeof from !== "string" || typeof to !== "string" || from === to) return text;
  const front = frontOfGallery(text);
  if (!front?.source) return text;
  const model = modelOf(front);
  if (model.locked) return text;
  const row = model.rows.find((each) => isTitle(each));
  if (!row) return text;
  const value = row.type === "empty" ? "" : String(row.text ?? "").replace(/\s+/g, " ").trim();
  if (value !== from.replace(/\s+/g, " ").trim()) return text;
  try {
    const out = editGalleryProperties(text, { op: "text", at: [row.line, row.col], text: to, hash: front.hash });
    return out.refused ? text : out.file;
  } catch {
    return text;
  }
}

/**
 * How many properties of Gallery document `text` a conversion that writes none of them loses (its plain text's, its Markdown's
 * while that writes no front matter): the rows its property table shows (each key of the top level, each comment), its `title`
 * left out where it says `title` (the big title's words: the big title is written); one for a script it shows whole or not at
 * all that holds words (YAML that does not read as keys and values, a type of neither kind, a head cut short inside it); one
 * for each script after the first (Gallery reads the first alone); 0 for none.
 */
export function propertyCount(text, { title = null } = {}) {
  const front = frontOfGallery(text);
  if (!front) return 0;
  const others = Math.max(0, front.count - 1);
  if (!front.source) return others + (front.inner === null || front.inner.trim() ? 1 : 0);
  const model = modelOf(front);
  if (model.locked) return others + 1;
  const big = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : null;
  const saysBig = (row) => isTitle(row) && big !== null && (row.type === "empty" ? "" : String(row.text ?? "").replace(/\s+/g, " ").trim()) === big;
  return others + (model.rows ?? []).filter((row) => !saysBig(row)).length;
}

const lineAt = (text, offset) => {
  let line = 1;
  for (let at = text.indexOf("\n"); at >= 0 && at < offset; at = text.indexOf("\n", at + 1)) line++;
  return line;
};
// A JSON value of the data the properties read as (Maps of the yaml package and TOML's model as objects).
const plain = (value) => {
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, inner]) => [String(key), plain(inner)]));
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return String(value);
  return value;
};

/**
 * What Gallery document `text` says of its properties, for gallery read and gallery check: null for none; else { kind ("yaml" |
 * "toml" | null), type, count, line and endLine (the script's, of the file), source (its source as written, null where its head
 * is cut short inside it), sourceLine (the file's line its source starts on), data (what it reads as: plain JSON, null where it
 * is not read), problem (null, or { kind: "count" | "type" | "unclosed" | "yaml" | "shape", line, words }: why it is read so) }.
 */
export function galleryPropertiesFacts(text) {
  const source = String(text ?? "");
  const front = frontOfGallery(source);
  if (!front) return null;
  const { found } = front;
  const facts = { kind: front.kind, type: front.type, count: front.count, line: lineAt(source, found.start), endLine: lineAt(source, Math.max(found.start, found.end - 1)), source: front.inner, sourceLine: lineAt(source, found.innerStart), data: null, problem: null };
  if (front.kind === null) return { ...facts, problem: { kind: "type", line: facts.line, words: front.type ?? "" } };
  if (front.inner === null) return { ...facts, problem: { kind: "unclosed", line: facts.line, words: "" } };
  if (front.kind === "yaml") {
    const error = parseDocument(front.inner, { prettyErrors: false }).errors[0] ?? null;
    if (error) return { ...facts, problem: { kind: "yaml", line: facts.sourceLine + lineAt(front.inner, Math.max(0, Math.min(front.inner.length, error.pos?.[0] ?? 0))) - 1, words: String(error.message).split("\n")[0] } };
  }
  const model = modelOf(front);
  if (model.locked) return { ...facts, problem: { kind: "shape", line: facts.sourceLine, words: "" } };
  const data = frontData(front.kind, front.inner, () => tomlData(model));
  return { ...facts, data: data instanceof Map ? plain(data) : null, ...(front.count > 1 ? { problem: { kind: "count", line: facts.line, words: String(front.count) } } : {}) };
}

/**
 * What gallery check says of Gallery document `text`'s properties: { failures (what to fix: a script of another type, one cut
 * short, YAML that does not read, properties that are no keys and values, two scripts), notes (the big title, its h1's words unless
 * `title` is given, and the properties' title apart: the big title counts) }, as gallery check's own words.
 */
export function propertyFindings(text, { title = bigTitleOf(text) } = {}) {
  const facts = galleryPropertiesFacts(text);
  const failures = [];
  const notes = [];
  if (!facts) return { failures, notes };
  const { problem } = facts;
  if (problem?.kind === "type") failures.push(`line ${problem.line}: its <script data-gallery-properties> has type="${problem.words}", which Gallery does not read as properties: write type="application/yaml" (or "application/toml" for TOML)`);
  else if (problem?.kind === "unclosed") failures.push(`line ${problem.line}: its <script data-gallery-properties> has no </script> in its <head>: close it before </head>`);
  else if (problem?.kind === "yaml") failures.push(`line ${problem.line}: its properties' YAML does not read (${problem.words.slice(0, 120)}): its page shows them whole and its property table changes nothing; write them as YAML keys and values`);
  else if (problem?.kind === "shape") failures.push(`line ${problem.line}: its properties are not keys and values ${facts.kind === "toml" ? "(TOML's key = value lines)" : "(a YAML map, each key at the line's start)"}: its page shows them whole and its property table changes nothing`);
  if (facts.count > 1) failures.push(`line ${facts.line}: its <head> has ${facts.count} <script data-gallery-properties>: Gallery reads and writes the first alone; put all the properties in that one and take the others off`);
  const said = facts.data && typeof facts.data.title === "string" ? facts.data.title.replace(/\s+/g, " ").trim() : null;
  const big = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : null;
  if (said !== null && big !== null && said !== big) notes.push(`line ${facts.sourceLine}: its properties' title is "${said}" but its big title (the <h1 class="doc-title">) is "${big}": the big title counts (its page and its export show it, and Gallery writes the properties' title after it when the reader renames the document); to rename it, change the <h1> and the properties' title alike`);
  return { failures, notes };
}

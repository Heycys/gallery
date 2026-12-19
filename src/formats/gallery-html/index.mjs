import { identityParts, nativeIdOf, sameNativeId } from "../../core/documents/identity.mjs";

// Gallery HTML (docs/folders.md "Gallery HTML"):
// a Gallery document that is one .html file in a folder, beside Markdown, plain pages and data files. What it says of itself is
// in its own file:
//
//   <head>  <meta name="gallery:format" content="1">           the format and its version (FORMAT_VERSION): what tells it
//                                                               from a plain page, read lazily (below)
//           <meta name="gallery:id" content="<UUID>">         its Native ID: a random UUID of its own, never any machine's
//                                                               file id; a copy made outside has the same, Gallery's own copy
//                                                               a new one; the one that counts where the two differ
//           <meta name="description" content="…">             its description
//           <meta name="gallery:look" content="font=serif;…">  its author's look (6.5: under the reader's own, which is kept
//                                                               in the data folder and never in the file)
//           <title>                                           its name opened on its own (the page's title kept in step)
//   <body>  <main class="doc-page" data-doc-id="<UUID>">       the same Native ID (gallery check says where they differ;
//                                                               Gallery's write makes data-doc-id the head's)
//             <header class="doc-header">(its icon)<h1 class="doc-title">…</h1></header> …its blocks…
//
// When it was made is the FileRegistry's (created). This module is pure (no disk, no editor): what a text declares,
// whether it is a Gallery document, and the splices that write its head's facts into it, each one place of the text
// (nothing else of the file changes: 6.7). The editor's in-place write of its blocks is src/editor/source/in-place/.
//
// Lazy detection (6.3): an .html is a plain page by its name until it is looked at. A look at its first 8 KB (hinted)
// is a hint alone; opening it (verdict) says for sure: the declaration, a version this Gallery reads, and the structure (a
// main.doc-page in its body). A watcher's event makes a detection stale (src/server/html-detect.mjs), never decides it.

/** The format's version Gallery writes, and those it reads. */
export const FORMAT_VERSION = 1;
export const READ_VERSIONS = Object.freeze([1]);
/** How much of a file a hint reads. */
export const HINT_BYTES = 8 * 1024;

const escapeAttribute = (value) => String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The metas of `text`'s head, in order: [{ name, content, start, end, contentRange?, charset }] (offsets of `text`): the real
 * head's alone, read by a parse tree (src/core/documents/identity.mjs identityParts: a "<meta" in a script, a style, a comment
 * or a <template> is none).
 */
export const headMetas = (text) => identityParts(text).metas;

// An export (gallery export, the workbench's) keeps its source's gallery:format and gallery:id but says what it was made
// from in <meta name="doc-export-source">: a page for readers, never an editable source (put in a folder it is a plain
// page, read-only; its source's Native ID never a second document's).
const EXPORT_META = "doc-export-source";

/** Whether a file's first bytes (`text`, its first HINT_BYTES as UTF-8) declare Gallery HTML: a hint, never sure. */
export const hinted = (text) => {
  const metas = headMetas(String(text ?? "").slice(0, HINT_BYTES));
  return metas.some((meta) => meta.name === "gallery:format") && !metas.some((meta) => meta.name === EXPORT_META);
};

// The format head metas `metas` declare (identityParts' of a text).
const declaredIn = (metas) => {
  const meta = metas.find((each) => each.name === "gallery:format");
  if (!meta) return { declared: false, version: null };
  const version = /^\s*(\d{1,4})\s*$/.exec(meta.content ?? "")?.[1];
  return { declared: true, version: version ? Number(version) : null };
};

/** The format `text` declares: { declared, version (an integer, null for none that reads) }. */
export const declaredFormat = (text) => declaredIn(headMetas(text));

/**
 * Whether `text` is a Gallery document, opened (6.3): { gallery: true, version } for a declaration of a version this Gallery
 * reads and a main.doc-page; else { gallery: false, reason: "undeclared" | "export" (an export of one: a page for readers) |
 * "version" (a newer format's: shown as a plain page, never written) | "structure" (no main.doc-page) }. Its text read once
 * (identityParts: a text past the 2 MB it keeps was parsed three times, MF-5b's recheck, its sixth).
 */
export function verdict(text) {
  const parts = identityParts(text);
  const { declared, version } = declaredIn(parts.metas);
  if (!declared) return { gallery: false, reason: "undeclared" };
  if (parts.metas.some((meta) => meta.name === EXPORT_META)) return { gallery: false, reason: "export", version };
  if (!READ_VERSIONS.includes(version)) return { gallery: false, reason: "version", version };
  const { main } = parts;
  if (!main || !main.classes.includes("doc-page")) return { gallery: false, reason: "structure", version };
  return { gallery: true, version };
}

/**
 * What `text` says of itself in its head and its main: { nativeId (the head's gallery:id where it has a UUID's shape, trimmed
 * and in lower case: src/core/ids.mjs nativeIdOf; null for none), mainId (main's data-doc-id as written), description, look
 * (the gallery:look's choices: parseLook), title (<title>'s words), version }. Read by a parse tree: the real head's metas,
 * the first real main (identityParts).
 */
export function headOf(text) {
  const parts = identityParts(text);
  const meta = (name) => parts.metas.find((each) => each.name === name) ?? null;
  return {
    nativeId: nativeIdOf(meta("gallery:id")?.content),
    mainId: parts.main?.id ?? null,
    description: meta("description")?.content ?? null,
    look: parseLook(meta("gallery:look")?.content ?? ""),
    title: parts.title === null ? null : parts.title.replace(/\s+/g, " ").trim(),
    version: declaredIn(parts.metas).version,
  };
}

/**
 * An author's look written in gallery:look (`font=serif;size=large`, `size=17`: 字体大小 a body text's px since 2026-12-17): its choices
 * ({ font: "serif", … }), what is no name=value of letters and figures left out (shared/document-look.mjs knownLook says which it knows).
 */
export function parseLook(value) {
  const look = {};
  for (const part of String(value ?? "").split(/[;,]/)) {
    const found = /^\s*([a-z]+)\s*=\s*([a-z0-9]+)\s*$/i.exec(part);
    if (found) look[found[1].toLowerCase()] = found[2].toLowerCase();
  }
  return look;
}
/**
 * A look's choices as gallery:look writes them: each not "default", in the order given, `name=value` joined by ";". With `defaults`,
 * a "default" too: a choice of the author's that is the default, over the look every document shows (gallery set's, 5a-Z).
 */
export const lookValue = (look, { defaults = false } = {}) => Object.entries(look ?? {}).filter(([, value]) => typeof value === "string" && value && (defaults || value !== "default")).map(([name, value]) => `${name}=${value}`).join(";");

// The line ending of `text` (CRLF where it has more of them than bare LF), and the blanks a line starting at `at` opens with.
const eolOf = (text) => ((text.match(/\r\n/g) ?? []).length > (text.match(/(?<!\r)\n/g) ?? []).length / 2 ? "\r\n" : "\n");
const indentAt = (text, at) => /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", at - 1) + 1))[0];

/**
 * The splices of `text` ([{ start, end, text }], in order, apart) that write `facts` into it, each one place: { nativeId,
 * description, look (choices, or a gallery:look value; "" or {} takes the meta's value to ""), format (true: the declaration
 * when it has none) } each given writes its meta's content where it is, or a new meta line after the charset (else
 * after the declaration, else at the head's start), in the file's line ending and indentation; `syncMain` (with the Native
 * ID the file has or is given): main's data-doc-id made the same (9.5's 6: the head's counts). Nothing for what is already so.
 */
export function headSplices(text, { nativeId = undefined, description = undefined, look = undefined, format = false, syncMain = false } = {}) {
  const parts = identityParts(text);
  const { metas } = parts;
  const splices = [];
  const eol = eolOf(text);
  const declaration = metas.find((each) => each.name === "gallery:format");
  const charset = metas.find((each) => each.charset);
  // Where a new meta goes: after the charset, the declaration, or the head's start tag (in that order), each as a line of its own
  // (near the head's top: the recheck's low 5).
  const anchor = charset ?? declaration ?? null;
  const insertAt = anchor ? anchor.end : parts.head ? parts.head.end : null;
  const indent = anchor ? indentAt(text, anchor.start) : parts.head ? indentAt(text, parts.head.start) : "";
  const inserted = [];
  const set = (name, value) => {
    const meta = metas.find((each) => each.name === name);
    if (meta) {
      // A Native ID the same but for its case or blanks is left as written (never normalised in the file).
      if (meta.content === value || (name === "gallery:id" && sameNativeId(meta.content, value))) return;
      if (meta.contentRange) splices.push({ start: meta.contentRange.start, end: meta.contentRange.end, text: `content="${escapeAttribute(value)}"` });
      else {
        const at = text.lastIndexOf(">", meta.end - 1);
        const close = text[at - 1] === "/" ? at - 1 : at;
        splices.push({ start: close, end: close, text: ` content="${escapeAttribute(value)}"` });
      }
      return;
    }
    if (insertAt === null) return;
    inserted.push(`${eol}${indent}<meta name="${name}" content="${escapeAttribute(value)}">`);
  };
  if (format && !declaration) set("gallery:format", String(FORMAT_VERSION));
  if (nativeId !== undefined && nativeId !== null) set("gallery:id", nativeId);
  if (description !== undefined && description !== null) set("description", String(description));
  if (look !== undefined && look !== null) set("gallery:look", typeof look === "string" ? look : lookValue(look));
  if (inserted.length) splices.push({ start: insertAt, end: insertAt, text: inserted.join("") });
  if (syncMain) {
    const id = nativeId ?? nativeIdOf(metas.find((each) => each.name === "gallery:id")?.content);
    const { main } = parts;
    if (id && main) {
      if (main.idRange && !sameNativeId(main.id, id)) splices.push({ start: main.idRange.start, end: main.idRange.end, text: `data-doc-id="${id}"` });
      else if (!main.idRange) {
        const at = main.end - main.closes.length;
        splices.push({ start: at, end: at, text: ` data-doc-id="${id}"` });
      }
    }
  }
  // Each splice falls on the head's metas (or where a new one goes) and main's start tag alone (a slip there would write into a
  // script, a style or a comment that holds "<main" or "<meta": the parse tree's places only).
  const within = (splice, start, end) => splice.start >= start && splice.end <= end;
  for (const splice of splices) {
    const ok = metas.some((meta) => within(splice, meta.start, meta.end)) || (splice.start === insertAt && splice.end === insertAt) || (parts.main && within(splice, parts.main.start, parts.main.end));
    if (!ok) throw new Error(`headSplices: a splice at ${splice.start}-${splice.end} is on no meta of the head and not on main's start tag`);
  }
  return splices.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** `text` with `splices` made (headSplices', in order and apart). */
export function withSplices(text, splices) {
  let out = "";
  let at = 0;
  for (const { start, end, text: put } of splices) {
    out += text.slice(at, start) + put;
    at = end;
  }
  return out + text.slice(at);
}

/**
 * What gallery check says of `text`'s identity (9.5's 6): null when it is well, else { problem, fix } in English (the
 * command's): main's data-doc-id another than the head's gallery:id; a gallery:id that is no UUID.
 */
export function identityProblem(text) {
  const parts = identityParts(text);
  const meta = parts.metas.find((each) => each.name === "gallery:id");
  if (meta && !nativeIdOf(meta.content)) return { problem: `its <meta name="gallery:id"> (${JSON.stringify(meta.content)}) is no UUID`, fix: "write a UUID there (any random one: it is this document's own id), the same on <main data-doc-id>" };
  const nativeId = nativeIdOf(meta?.content);
  const mainId = parts.main?.id ?? null;
  if (nativeId && mainId !== null && !sameNativeId(mainId, nativeId)) return { problem: `<main data-doc-id="${mainId}"> is not its <meta name="gallery:id"> (${meta.content.trim()})`, fix: `write data-doc-id="${meta.content.trim()}" on <main>: the head's id is the document's (Gallery writes it so at its next edit)` };
  return null;
}

/** The format's capabilities (src/core/formats.mjs CAPABILITIES) of a Gallery document of `size` bytes. */
export const capabilities = () => ({ edit: true, blocks: true, components: true, review: true, revert: true, history: true, export: true, annotate: true, info: true, look: true, source: "its blocks edited on its page; its source the Agent's" });

/**
 * The hint line (6.7 of the plan; 2b): a small line at the start of the <body> of a Gallery document Gallery makes, its style
 * inline so that a plain browser shows it with no kit: this is Gallery's editable draft, open it in Gallery, share it by
 * exporting it from Gallery. Gallery takes it off wherever it draws the file (the pages it serves: src/server/folder-view.mjs
 * servedView; a folder runtime's view of it, its search and 隔离预览; gallery read blanks it) and off an export (withoutDraftMarks:
 * never in the offline file); an Agent sees it in the text and keeps it (the skill says so). It stands outside <main>: no block of the document, never
 * a unit an edit writes, kept byte for byte by every write in place.
 */
export const DRAFT_NOTE = "data-gallery-note";
const NOTE_STYLE = "margin:0 0 16px;padding:6px 10px;border-radius:6px;background:#f3f3f1;color:#6b6b68;font:12px/1.6 system-ui,-apple-system,'Segoe UI',sans-serif";
const escapeText = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** The hint line's element, its words `words` (the file's language: src/shared/file-language.mjs DRAFT_NOTE_WORDS). */
export const draftNote = (words) => `<p ${DRAFT_NOTE} style="${NOTE_STYLE}">${escapeText(words)}</p>`;
// The hint line in a text: its element alone on its line (that line taken out whole: its indentation and its line break), else
// the element alone.
const NOTE_ELEMENT = /<p\b[^>]*\sdata-gallery-note(?=[\s=>/])[^>]*>[\s\S]*?<\/p\s*>/.source;
const NOTE_LINE = new RegExp(`^[ \\t]*${NOTE_ELEMENT}[ \\t]*\\r?\\n`, "gim");
const NOTE_ANY = new RegExp(NOTE_ELEMENT, "gi");
/** `text` without its hint line (an export's, a page's served view): every such element, and the line it stood alone on. */
export const withoutDraftNote = (text) => String(text ?? "").replace(NOTE_LINE, "").replace(NOTE_ANY, "");
/** Whether `text` has the hint line. */
export const hasDraftNote = (text) => new RegExp(NOTE_ELEMENT, "i").test(String(text ?? ""));
// The comment in the head of a Gallery document Gallery makes, for an Agent reading it as text (src/shared/file-language.mjs
// DRAFT_COMMENT, either language), alone on its line.
const DRAFT_COMMENT = /^[ \t]*<!--\s*(?:Gallery 文档：|A Gallery document:)[\s\S]*?-->[ \t]*\r?\n/m;
const lineBreaks = (found) => found.replace(/[^\r\n]/g, "");
/**
 * `text` as its offline file is made of it (an export's): its hint line and its head's comment for Agents taken off, the lines they
 * stood alone on left empty (their line breaks kept, \r\n as \r\n), so that a line an export's checks name is the file's line (5a-C2:
 * taken out whole, they made every line after them two fewer, the comment's and the hint's).
 */
export const withoutDraftMarks = (text) => blankDraftNote(String(text ?? "").replace(DRAFT_COMMENT, lineBreaks).replace(NOTE_LINE, lineBreaks));
/** `text` with its hint line's element blanked where it stands, its line breaks kept (what gallery read reads: lines numbered as the file's). */
export const blankDraftNote = (text) => String(text ?? "").replace(NOTE_ANY, (element) => element.replace(/[^\r\n]/g, ""));

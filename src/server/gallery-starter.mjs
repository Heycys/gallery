import { starterPage } from "../render/reports.mjs";
import { newNativeId } from "../core/ids.mjs";
import { draftNote, headSplices, withSplices } from "../formats/gallery-html/index.mjs";
import { DRAFT_COMMENT, DRAFT_NOTE_WORDS, fileLanguage, fileWords } from "../shared/file-language.mjs";

// A new Gallery document as one .html of a folder (2a; docs/folders.md
// "Gallery HTML"): the starter's page (src/render/starter/, as a workspace's new document's: its skeleton, its header, one empty
// paragraph to write in) with the head of the format: gallery:format, its Native ID (a new UUID, never any file id: gallery:id,
// and the same on main's data-doc-id), an empty description and author's look; a comment for an Agent that opens it as text;
// and (2b) the hint line at the start of its <body> (draftNote: what a plain browser shows of a draft, which Gallery takes off
// as it shows and exports it). Its title, when one is given, in its <title> and its big title. The comment and the hint in the
// file's language (src/shared/file-language.mjs: the system's, or GALLERY_LANGUAGE).

/** The text of a new Gallery document (`title`, "" for an untitled one; `lang`: its page's language; `nativeId`: a given one, else new). */
export async function galleryStarter({ title = "", lang = null, nativeId = newNativeId(), language = fileLanguage() } = {}) {
  const { html } = await starterPage("draft", title, "", { blank: true, lang });
  const stamped = withSplices(html, headSplices(html, { format: true, nativeId, description: "", look: "", syncMain: true }));
  const comment = `<!-- ${fileWords(DRAFT_COMMENT, language)} -->`;
  return stamped
    .replace(/(\s*)<\/head>/i, (all, blank) => `\n  ${comment}${blank}</head>`)
    .replace(/(<body\b[^>]*>)(\r?\n)([ \t]*)/i, (all, body, eol, indent) => `${body}${eol}${indent}${draftNote(fileWords(DRAFT_NOTE_WORDS, language))}${eol}${indent}`);
}

import { newNativeId } from "../../core/ids.mjs";
import { headSplices, withSplices } from "../../formats/gallery-html/index.mjs";
import { starterPage } from "../../render/reports.mjs";
import { escapeText } from "../../shared/escape.mjs";

// A plain text file as a Gallery document (转换为 › Gallery 文档, MF-18a; docs/folders.md "Converting"): its title the file's
// name (the stem, as an import names a page of no title), its text the page's paragraphs, a run of lines between blank lines a
// paragraph and each line break in it a <br> (so that the document read as text, gallery read --format text, gives the lines
// back: the way back, ./documents.mjs, leaves the title out where it is the file's name). Each character as written; what a
// page shows of white space is HTML's (a run of spaces one space, a line's leading and trailing ones none, a tab a space), and
// a blank line more than one between paragraphs is none: those are what it loses (textLossCounts), and a text with none of them
// comes back as it was, byte for byte (its line ends LF, one at its end).

const BOM = String.fromCharCode(0xfeff);
const blankLine = (line) => /^[ \t]*$/.test(line);

/** `text` as lines: its BOM off, CRLF and CR as LF. */
const linesOf = (text) => String(text ?? "").replace(BOM, "").replace(/\r\n?/g, "\n").split("\n");

/** The paragraphs of `text`: each its lines (a run of lines that are not blank, between blank ones). */
export function textParagraphs(text) {
  const paragraphs = [];
  let current = null;
  for (const line of linesOf(text)) {
    if (blankLine(line)) current = null;
    else if (current) current.push(line);
    else paragraphs.push((current = [line]));
  }
  return paragraphs;
}

/**
 * What a Gallery document made of `text` does not keep: [key, n] pairs (./losses.mjs): "spaces", each line's leading or
 * trailing white space, a run of two spaces or more and a tab within it (a page shows one space: HTML's); "blank", each place
 * more than one blank line stands between paragraphs (or a blank line before the first, or more than the one line break after
 * the last, or a blank line holding spaces).
 */
export function textLossCounts(text) {
  const lines = linesOf(text);
  // The one line break a text ends with leaves an empty last line: no blank line of its own.
  if (lines.at(-1) === "") lines.pop();
  let spaces = 0;
  let blank = 0;
  let run = 0;
  let seen = false;
  for (const line of lines) {
    if (blankLine(line)) {
      if (line) spaces++;
      run++;
      continue;
    }
    if (run && (!seen || run > 1)) blank++;
    run = 0;
    seen = true;
    spaces += (line.match(/^[ \t]+|[ \t]+$|(?<=\S)[ \t]*(?:\t| {2})[ \t]*(?=\S)/g) ?? []).length;
  }
  if (run) blank++;
  return [["spaces", spaces], ["blank", blank]].filter(([, n]) => n > 0);
}

/**
 * The text of a Gallery document made of `text` (a plain text file's): the starter's page (src/render/starter/, as 新建's and an
 * import's, its head the format's: gallery:format, a new Native ID on it and on main's data-doc-id, an empty description and
 * look) titled `title`, its paragraphs textParagraphs', no paragraph an empty one to write in. `lang`: the page's language
 * (an English page when the text holds no Chinese, as an import's: src/transfer/import.mjs markdownPage).
 */
export async function textToGallery(text, { title = "", lang = null } = {}) {
  const chinese = /[㐀-鿿]/.test(String(text ?? ""));
  const { html } = await starterPage("draft", title, "", { blank: true, lang: lang ?? (chinese ? null : "en") });
  const paragraphs = textParagraphs(text).map((lines) => `<p>${lines.map((line) => escapeText(line)).join("<br>")}</p>`);
  const at = html.indexOf("\n    <p></p>");
  if (at < 0) throw new Error("The starter's empty paragraph was not found.");
  const body = paragraphs.length ? paragraphs.map((paragraph) => `\n    ${paragraph}`).join("") : "\n    <p></p>";
  const filled = `${html.slice(0, at)}${body}${html.slice(at + "\n    <p></p>".length)}`;
  return withSplices(filled, headSplices(filled, { format: true, nativeId: newNativeId(), description: "", look: "", syncMain: true }));
}

import path from "node:path";
import { identityParts } from "../core/documents/identity.mjs";
import { escapeText } from "../shared/escape.mjs";
import { blankDraftNote, headOf, identityProblem } from "../formats/gallery-html/index.mjs";
import { propertyFindings } from "../formats/gallery-html/property-table.mjs";
import { headerChanged, shownSource } from "../editor/source.mjs";
import { withNeededKitTags } from "../render/assets.mjs";
import { identityFailures } from "../render/identity-checks.mjs";
import { checkReports, quickFailures } from "../render/pipeline.mjs";
import { newNames } from "../shared/new-names.mjs";
import { looseHinted, withoutDocumentLinks } from "./gallery-export.mjs";

// A local folder's Gallery document (one .html, 2a) checked as gallery check <file> checks it (src/cli/gallery-file.mjs
// checkGalleryFiles) and as its page's note says it (5a-T: render/preview-checks.mjs checkPanel on the folder runtime's editing
// page, the fast checks alone, as a workspace's document's page had them): read as its page shows it (its natural HTML the kit's in
// memory, its hint line blanked, so that each finding names the file's own line), its links to other documents the folder's to
// follow (none a file an export holds), its metadata its <head>'s; its identity its own Native ID or none, never held to a slug.

/**
 * What the checks read of the text `text` of the Gallery document at `place` (src/core/documents/place.mjs; `file` its path):
 * the report src/render/pipeline.mjs checks ({ slug: `slug`, the name a finding is said under, place, directory, htmlPath,
 * metadataPath, written, html, fileSha256, metadata }).
 */
export function galleryCheckReport(text, { slug, place, file }) {
  const head = headOf(text);
  const title = /<h1\b[^>]*class="[^"]*\bdoc-title\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(text)?.[1]?.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim() ?? head.title ?? "";
  const blank = blankDraftNote(text);
  return {
    slug, place, directory: path.dirname(file), htmlPath: file, metadataPath: path.join(path.dirname(file), "(its <head>)"),
    written: newNames(blank), html: withoutDocumentLinks(shownSource(blank, { finish: withNeededKitTags }).text), fileSha256: null,
    metadata: { title, description: head.description || title || "-", type: "report" },
  };
}

// The structure checks' word on a workspace's document's id (its slug's): none of a Gallery document's, whose id is its own.
const SLUG_ID = /^main\[data-doc-id\] is "|^main\.doc-page needs data-doc-id=/;

/**
 * The failures `failures` the checks found of `report` (galleryCheckReport's) as a Gallery document's: its identity's its own, a file
 * opened by itself said so, and its properties in its head read (src/formats/gallery-html/property-table.mjs propertyFindings: a
 * type of neither YAML's nor TOML's, one cut short, YAML that does not read, two scripts).
 */
export function galleryFailures(report, failures) {
  const own = identityProblem(report.written);
  return looseHinted(report.place, [...failures.filter((message) => !SLUG_ID.test(message)), ...identityFailures(report.written), ...(own ? [`${own.problem}: ${own.fix}`] : []), ...propertyFindings(report.written).failures]);
}

/** The fast checks' failures (render/pipeline.mjs quickFailures) of the Gallery document `text` at `place`, as gallery check <file> says them. */
export function galleryQuickFailures(text, options) {
  const report = galleryCheckReport(text, options);
  return galleryFailures(report, quickFailures(report));
}

// Only add missing head fields. Never guess a chart's data, rewrite the body, replace an
// author's values or partially repair a file with other outstanding failures.
export function repairMetadata(text, options) {
  const { head, metas, title: existing } = identityParts(text);
  if (!head || !metas.some(meta => meta.name === "gallery:format")) return null;
  const failures = galleryQuickFailures(text, options);
  const lines = [];
  if (failures.includes("missing viewport metadata") && !metas.some(meta => meta.name === "viewport")) {
    lines.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  }
  if (failures.includes("missing document title") && existing === null) {
    const title = headerChanged(shownSource(text).text).before?.title?.trim();
    if (title) lines.push(`<title>${escapeText(title)}</title>`);
  }
  if (!lines.length) return null;
  const start = metas.find(meta => meta.charset)?.end ?? head.end;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const indent = /^[ \t]*/.exec(text.slice(text.lastIndexOf("\n", start) + 1))[0];
  const after = lines.map(line => newline + indent + line).join("");
  const file = text.slice(0, start) + after + text.slice(start);
  // Only the candidate needs the CLI's full static checks. The preview skips script and chart diagnostics.
  const report = galleryCheckReport(file, options);
  const failuresAfter = checkReports([report]).get(report.slug) ?? [];
  if (galleryFailures(report, failuresAfter).length) return null;
  return { file, splices: [{ start, end: start, after }] };
}

/** How the command names a file to check (its path, in double quotes when it holds a space or a character a shell reads). */
export const checkWord = (file) => (/[\s"'`$&|;<>()^%!]/.test(file) ? `"${file.replaceAll('"', '\\"')}"` : file);

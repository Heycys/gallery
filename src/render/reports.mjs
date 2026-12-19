import fs from "node:fs/promises";
import path from "node:path";
import { newNames } from "../shared/new-names.mjs";
import { escapeMarkup } from "../shared/escape.mjs";
import { fileLanguage, htmlLang, languageOf } from "../shared/file-language.mjs";
import { sha256 } from "../shared/files.mjs";
import { starterDirectory } from "../shared/paths.mjs";
import { isSlugName, slugPattern } from "../shared/places.mjs";
import { needResolver } from "../core/documents/place.mjs";

// Documents as the pipeline reads them: a scratch folder's (src/cli/scratch-documents.mjs: <name>/doc.html with the doc.json
// beside it, read by the document's place; checked; fileSha256: the sha256 of the source's bytes as read), and the starter's
// page in memory (starterPage: a new Gallery document's, src/server/gallery-starter.mjs, and an import's,
// src/transfer/folder-import.mjs). 0.5.0 (5a-G): a workspace's documents, and the new one written from the starter into it
// (createReportFromStarter), went with the workspaces.

/**
 * `documents` ({ directory, places, looks }: the folder the documents are in, its resolver of places,
 * src/core/documents/place.mjs, and its look service: a scratch folder's, src/cli/scratch-documents.mjs, or a folder
 * runtime's) when all three are given, else an error saying `who` needs them: what every function of the pipeline that
 * reads documents asks first. None of them falls back to a folder of its own: the caller gives its own.
 */
export function needDocuments(documents, who) {
  if (typeof documents?.directory !== "string") throw new Error(`${who} needs the folder its documents are in (directory): none was given`);
  needResolver(documents.places, who);
  if (typeof documents.looks?.shown !== "function") throw new Error(`${who} needs the look service of its runtime (looks): none was given`);
  return documents;
}

// The report of document `slug` of the folder's `places` (src/core/documents/place.mjs), its place in it, and its look service
// `looks`: its file the place's source (<name>/doc.html of a scratch folder), its doc.json the one beside it.
async function loadReport(slug, { places, looks }) {
  if (!slugPattern.test(slug)) {
    throw new Error(`A document's folder name must be lowercase kebab-case: ${slug}`);
  }

  const place = places.placeOf(slug);
  if (!place) throw new Error(`No document can be called ${slug}: it is a name the folder keeps`);
  const directory = place.baseDir;
  const htmlPath = place.sourcePath;
  const metadataPath = path.join(path.dirname(htmlPath), "doc.json");
  const [htmlName, jsonName] = [path.basename(htmlPath), path.basename(metadataPath)];
  let bytes;
  let metadataSource;
  try {
    [bytes, metadataSource] = await Promise.all([
      fs.readFile(htmlPath),
      fs.readFile(metadataPath, "utf8"),
    ]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const exists = await fs.stat(directory).then(() => true, () => false);
    throw new Error(exists ? `${directory} needs both ${htmlName} and ${jsonName}.` : `${directory} does not exist.`);
  }
  let metadata;
  try {
    metadata = JSON.parse(metadataSource);
  } catch (error) {
    throw new Error(`${jsonName} is not valid JSON: ${error.message}`);
  }

  // An untitled document (the workbench's 新建, its title not written yet) has an empty title, its page
  // saying 未命名文档 (docs/editor.md "Title"); the description and the type are never empty.
  if (typeof metadata.title !== "string") throw new Error(`${jsonName} is missing a title.`);
  for (const field of ["description", "type"]) {
    if (typeof metadata[field] !== "string" || metadata[field].trim() === "") {
      throw new Error(`${jsonName} is missing a non-empty ${field}.`);
    }
  }
  // Optional: where the material came from, when the author names it.
  if (metadata.source !== undefined && typeof metadata.source !== "string") throw new Error(`${jsonName} source must be a string when given.`);

  return { slug, place, places, looks, directory, htmlPath, metadataPath, html: bytes.toString("utf8"), fileSha256: sha256(bytes), metadata };
}

// The names of the documents of folder `directory`, sorted: each folder of it named as a document may be, holding a doc.html.
async function documentNames(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const names = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isSlugName(entry.name)) continue;
    if (await fs.stat(path.join(directory, entry.name, "doc.html")).then((stat) => stat.isFile(), () => false)) names.push(entry.name);
  }
  return names.sort();
}

/**
 * Load the named reports, or every report when no slug is given (each folder of `directory` named as a document may be, with
 * a doc.html), from the folder `directory` (given always, with its resolver `places` and look service `looks`: needDocuments).
 * Each report loads on its own: a broken report is returned in `failures` (slug -> messages) and never blocks the rest.
 * Each carries its `place`, its folder's resolver `places` and the look service `looks`, which the render and the notes take.
 * `prepare`: the text read as each report's `html` instead of its file's (a function of the report:
 * the npm commands' natural HTML made the kit's in memory, src/cli/natural.mjs), the file's then its
 * `written` (what the notes advise is written there: notesOf); the file is not written.
 */
export async function loadReports(slugs = [], { directory, places, looks, prepare = null } = {}) {
  needDocuments({ directory, places, looks }, "loadReports");
  const selected = slugs.length > 0 ? [...new Set(slugs)] : await documentNames(directory);
  if (selected.length === 0) throw new Error(`No documents in ${path.resolve(directory)}`);

  const reports = [];
  const failures = new Map();
  for (const slug of selected) {
    try {
      const report = await loadReport(slug, { places, looks });
      if (prepare) [report.written, report.html] = [newNames(report.html), prepare(report)]; // the file's text, its old names new (shared/old-names.mjs)
      reports.push(report);
    } catch (error) {
      failures.set(slug, [error.message]);
    }
  }
  return { reports, failures };
}

// A language tag a page's lang may be set to (en, zh-CN…), as an import's is (src/transfer/import.mjs).
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

// The words of the starter's section for an Agent to replace, in the language the page is written in
// (shared/file-language.mjs: the system's, else the page's own lang). They are what a reader who opens the
// document before the Agent writes it sees; nothing reads them: the section is found, and the checks fail
// while it remains, by its data-doc-placeholder, in either language.
const STARTER_WORDS = {
  zh: ["文档正文", "用文档内容替换这一节。"], // its heading, its line
  en: ["Document body", "Replace this section with the document's content."],
};

// The section the starter holds for an Agent to replace (data-doc-placeholder, with its comment).
const STARTER_SECTION = /\n[ \t]*<!-- Starter content:[^\n]*-->\n[ \t]*<section\b[^>]*\sdata-doc-placeholder\b[\s\S]*?<\/section>/;

/**
 * The starter's page (src/render/starter/) and doc.json for document `slug`, kept in memory: { html, metadata }. With `blank`, one empty paragraph instead of the starter's section
 * (a page filled afterwards: the workbench's new report, an import, the page of the writing
 * preferences made again of their Markdown). With `lang` (a language tag), the page's lang instead
 * of the file language's, and the starter's words in its language (Chinese for zh*, else English).
 */
export async function starterPage(slug, title, description, { blank = false, lang = null } = {}) {
  const escapeHtml = (value) => escapeMarkup(value).replaceAll("'", "&#39;");
  const [htmlTemplate, metadataTemplate] = await Promise.all([
    fs.readFile(path.join(starterDirectory, "doc.html"), "utf8"),
    fs.readFile(path.join(starterDirectory, "doc.json"), "utf8"),
  ]);
  const metadata = { ...JSON.parse(metadataTemplate), title, description };
  const emptied = blank ? htmlTemplate.replace(STARTER_SECTION, "\n    <p></p>") : htmlTemplate;
  if (blank && emptied === htmlTemplate) throw new Error("The starter's placeholder section was not found.");
  const given = typeof lang === "string" && LANG.test(lang) ? lang : null;
  const language = given ? languageOf(given) : fileLanguage();
  const template = emptied.replace(/(<html\b[^>]*\slang=")[^"]*"/, (_, start) => `${start}${given ?? htmlLang(language)}"`);
  // Both in one pass, each written by a function: a replacement string would read "$&", "$$", "$`"
  // and "$'" in a title ("ARPU $$ 与 $& 对比") as patterns, and a later pass would replace a
  // placeholder's name written in an earlier one's value.
  const [heading, note] = STARTER_WORDS[language];
  const values = { SLUG: slug, TITLE: escapeHtml(title), HEADING: heading, NOTE: note };
  const html = template.replace(/__REPORT_(SLUG|TITLE|HEADING|NOTE)__/g, (_, name) => values[name]);
  return { html, metadata };
}

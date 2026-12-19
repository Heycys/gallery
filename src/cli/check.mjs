import { fileLanguage } from "../shared/file-language.mjs";
import { commandArguments, isOption, RetiredError, slugRefusal } from "./arguments.mjs";

// gallery check <file>... (./usage.mjs): files by their paths or their folders' addresses (3d: ./markdown-docs.mjs fileNamed),
// each by its format, those of one format together, one format's check after another's: Markdown files (a local folder's .md,
// any .md) checked as Markdown, each finding by its line (./markdown-check.mjs, docs/folders.md "The commands"); Gallery
// documents that are one .html each (2b: ./gallery-file.mjs checkGalleryFiles: their place their folder's, a file opened by itself
// the assets/ beside it, nothing written, then their look), and any other .html, a plain page, which has no check (a skip line,
// exit 0: skipLine below, MF-16c; before, it failed as no Gallery document); data files (./plain-docs.mjs checkDataFiles); plain
// text files, by their paths too since MF-16a (a YAML's syntax checked, MF-8, a JSON's, MF-16a; a .txt or .log has none, a skip
// line; ./plain-docs.mjs checkTextFiles); Excel workbooks (.xlsx, .xlsm: X5, ./sheet-docs.mjs checkWorkbooks: whether each reads, the
// formulas with no result saved, fullCalcOnLoad; one that does not open fails, no version of it kept). The shared kit's regressions live in npm run kit:check. A word that names no file (a
// slug, an old workspace's address) and a check of nothing named (0.5.0: no "every document") are refused in one line
// (./arguments.mjs slugRefusal), exit 1. Exits 1 when a document fails, unless --allow-failures. Each file named is kept by
// Gallery from then on (G10's mid 1: its versions, its review; ./markdown-edits.mjs keepFile), the file itself never written.

// What the skip line says of a file of a kind gallery check has no check for (MF-16c), in the file language (Chinese on a Chinese
// system, else English, GALLERY_LANGUAGE the other: ../shared/file-language.mjs): an Agent on either reads why nothing was checked,
// and that it is no failure of its own (G10's runs: a plain page's FAIL read as one, and an Agent may make it a Gallery document).
const SKIP_WORDS = {
  web: { zh: "普通网页：Gallery 照原样显示它，不检查它的写法；它不用改成 Gallery 文档", en: "a plain web page: Gallery shows it as it is and does not check how it is written; it need not become a Gallery document" },
  export: { zh: "Gallery 导出的离线文件：不检查它，要查就查它导出自的那份文档", en: "an offline file Gallery exported: not checked; check the document it was exported from" },
  text: { zh: "文本文件没有语法可查（Gallery 照原文显示）", en: "a text file has no syntax to check (Gallery shows it as its text)" },
  "text-read-only": { zh: "文本文件没有语法可查（Gallery 照原文显示，只读）", en: "a text file has no syntax to check (Gallery shows it as its text, read only)" },
  latex: { zh: "LaTeX 源文件：Gallery 不编译它，也不查它的写法；要查就用你自己的 TeX 工具编译一次", en: "a LaTeX source: Gallery compiles nothing and does not check how it is written; compile it with your own TeX tools to check it" },
};
/** The skip line of file `label` of kind `kind` (web, export, text, text-read-only, latex: SKIP_WORDS) in `language` ("zh" or "en"). */
export const skipLine = (label, kind, language = fileLanguage()) => `skip ${label}: ${SKIP_WORDS[kind][language === "zh" ? "zh" : "en"]}`;

/**
 * The line gallery check ends with when nothing failed: `pictures`, how many pictures of blocks its look
 * listed (to open before the hand-over); `unverified`, whether something was not looked at; `fix` and
 * `notes`, how many fix and note lines it printed. A fix line is done first (a check that said "hand the
 * document over" under one read as a contradiction to the Agents of 2026-12-04's runs); note lines are
 * advice; a hand-over of a small edit is a sentence or two (their hand-overs ran to three or four paragraphs).
 */
export function doneLine({ pictures = 0, unverified = false, fix = 0, notes = 0 } = {}) {
  if (fix) return `下一步：nothing failed, but first do what the ${fix === 1 ? "fix line above says" : `${fix} fix lines above say`} and run gallery check again`;
  const advice = notes ? ` (the note line${notes === 1 ? "" : "s"} above: advice, change what applies)` : "";
  if (pictures) return `下一步：open the ${pictures === 1 ? "picture" : `${pictures} pictures`} listed under look above and judge each block as a reader sees it; fix what looks wrong and run gallery check again (blocks you did not change are not pictured again, unless the document's own script or style changed: then all of them are), else hand the document over${advice}`;
  return `下一步：nothing failed${advice}: hand the document over${unverified ? ", saying what UNVERIFIED names" : ""}, briefly (a small edit: a sentence or two); no export unless the user asks`;
}

export async function run(argv) {
  const end = argv.indexOf("--");
  const named = argv.filter((argument, at) => (end === -1 || at < end) && !isOption(argument));
  const { fileNamed, namesFile, textKind } = await import("./markdown-docs.mjs");
  if (named.length === 0) throw new RetiredError(slugRefusal("", { none: true }));
  // A plain text file by its path too (MF-16a, D17; every command takes one since MF-16c: ./markdown-docs.mjs namesFile).
  const other = named.find((word) => !namesFile(word));
  if (other !== undefined) throw new RetiredError(slugRefusal(other));
  const { options } = commandArguments({ options: ["--allow-failures", "--no-look"], values: [], argv });
  const groups = { markdown: [], html: [], data: [], text: [], workbook: [] };
  for (const name of named) {
    const found = await fileNamed(name, { bytes: true });
    if (found.refused) {
      console.error(`问题：${found.refused}`);
      process.exit(1);
    }
    if (found.format === "markdown") groups.markdown.push(found);
    else if (found.format === "xlsx") groups.workbook.push(found);
    else if (found.format === "csv" || found.format === "jsonl") groups.data.push(found);
    else if (textKind(found.format)) groups.text.push(found);
    else groups.html.push(found);
  }
  // Each file checked kept by Gallery from now on, what it holds now among its versions (G10's mid 1: an Agent's next change of a
  // document no page has opened is taken back by gallery revert; ./markdown-edits.mjs keepFile). Nothing of the check's. The
  // Native ID Gallery last read of each .html read first: the keep's read takes the one its file says now into its record (an
  // Agent's rewrite with another UUID is the same file's, docs/folders.md), and the check's note of an id other than the one
  // last read goes by what was known before (./gallery-file.mjs nativeIdsLastRead).
  const lastRead = groups.html.length ? await (await import("./gallery-file.mjs")).nativeIdsLastRead(groups.html.map((doc) => doc.file)) : null;
  const { keepFile } = await import("./markdown-edits.mjs");
  for (const doc of [...groups.markdown, ...groups.html, ...groups.data, ...groups.text]) await keepFile(doc);
  const allow = options.has("--allow-failures");
  let failed = false;
  const each = async (run) => {
    process.exitCode = 0;
    await run();
    failed ||= Boolean(process.exitCode);
  };
  if (groups.markdown.length) {
    const { checkMarkdownFiles } = await import("./markdown-check.mjs");
    await each(() => checkMarkdownFiles(groups.markdown, { allow }));
  }
  if (groups.html.length) {
    const { checkGalleryFiles } = await import("./gallery-file.mjs");
    await each(() => checkGalleryFiles([...groups.html.map((doc) => doc.file), ...(allow ? ["--allow-failures"] : []), ...(options.has("--no-look") ? ["--no-look"] : [])], { docs: groups.html, lastRead }));
  }
  if (groups.data.length) {
    const { checkDataFiles } = await import("./plain-docs.mjs");
    await each(() => checkDataFiles(groups.data, { allow }));
  }
  if (groups.text.length) {
    const { checkTextFiles } = await import("./plain-docs.mjs");
    await each(() => checkTextFiles(groups.text, { allow }));
  }
  if (groups.workbook.length) {
    const { checkWorkbooks } = await import("./sheet-docs.mjs");
    await each(() => checkWorkbooks(groups.workbook, { allow }));
  }
  process.exitCode = failed ? 1 : 0;
}

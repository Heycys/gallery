import { createHash } from "node:crypto";
import { blankParts } from "../formats/xlsx/blank.mjs";
import { fileLanguage, htmlLang } from "../shared/file-language.mjs";
import { plainStarter } from "../shared/new-kinds.mjs";
import { createZip } from "../transfer/zip.mjs";
import { galleryStarter } from "./gallery-starter.mjs";

// What a new file of each kind (../shared/new-kinds.mjs) holds, for every place that makes one: the lifecycle's create (a folder's),
// a file opened by itself (./projects.mjs openLooseFile) and gallery new with no server (../cli/gallery-file.mjs).

const blanks = new Map(); // language → { bytes, digest }
/** A new blank workbook's bytes, in `language` ("zh", "en"): the same ones each time, whoever makes it and whenever. */
export function blankWorkbook(language = fileLanguage()) {
  if (!blanks.has(language)) {
    const bytes = createZip(blankParts(language), { at: new Date(1980, 0, 1) }); // (as Excel dates what is in its own)
    blanks.set(language, { bytes, digest: createHash("sha256").update(bytes).digest("hex") });
  }
  return blanks.get(language).bytes;
}
/** Whether the file with the sha256 `digest` is a blank workbook of Gallery's making, as it was made. */
export const isBlankWorkbook = (digest) => ["zh", "en"].some((language) => {
  blankWorkbook(language);
  return blanks.get(language).digest === digest;
});

/** What a new file of kind `format` holds at first: text, or bytes (a workbook's). `title`: a Gallery document's and a Markdown file's. */
export async function starterOf(format, { title = "" } = {}) {
  if (format === "gallery-html") return galleryStarter({ title, lang: htmlLang(fileLanguage()) });
  if (format === "markdown") return title ? `# ${title}\n` : "";
  if (format === "xlsx") return blankWorkbook();
  return plainStarter(format);
}

/** Why a new file could not be written, of the error its write threw: what the reader is told, or null for one that says nothing of the place. */
export function notMadeSaid(error) {
  if (error?.code === "ENOSPC" || error?.code === "EDQUOT") return "磁盘空间不够，没能新建";
  return ["EPERM", "EACCES", "EROFS"].includes(error?.code) ? "这个文件夹不让写入，没能在里面新建" : null;
}

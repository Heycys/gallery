// What the workbench's 导入 takes: by extension, each kind a converter of src/transfer/import.mjs. The import dialog's
// file picker offers them (accept), the server converts by them.

/** { kind: [extensions] } */
export const IMPORT_EXT = {
  markdown: [".md", ".markdown", ".mdx", ".txt", ".text"],
  html: [".html", ".htm", ".xhtml"],
  csv: [".csv", ".tsv"],
  docx: [".docx"],
  pdf: [".pdf"],
  epub: [".epub"],
  zip: [".zip"],
};

/** The lower-cased extension of a file's name, with its dot ("" for none). */
export const extOf = (name) => /\.[^./\\]+$/.exec(String(name).toLowerCase())?.[0] ?? "";

/** The kind of file `name` is ("markdown", "html", "csv", "docx", "pdf", "epub", "zip"), or null for one the import does not take. */
export const kindOf = (name) => Object.keys(IMPORT_EXT).find((kind) => IMPORT_EXT[kind].includes(extOf(name))) ?? null;

/** The biggest file the import takes, 5 GB (the import dialog says it under the drop area). */
export const IMPORT_LIMIT = 5 * 1024 ** 3;

/** The extensions of the pictures a page shows (an upload's picture, a picture of the disk beside a Markdown file). */
export const PICTURE_EXT = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico"];

/**
 * The path upload name `name` gives its file in the set it came in, "/" between the parts (import-pictures: a file of a folder
 * dropped on the import dialog or chosen by 选择文件夹 is uploaded by its path in that folder, "资料/img/点.png", so that a page
 * finds its pictures by their paths, two of one name in two folders never taken for each other). A name that is no such path (a
 * file chosen alone; a part "..", which would leave the set) gives its last part alone, as every upload's name was read before.
 */
export function setPathOf(name) {
  const parts = String(name ?? "").replace(/\\/g, "/").split("/").filter((part) => part !== "" && part !== ".");
  if (!parts.length) return "";
  return parts.includes("..") ? parts.filter((part) => part !== "..").at(-1) ?? "" : parts.join("/");
}

import path from "node:path";
import { NEW_DESCRIPTION, fileWords } from "../shared/file-language.mjs";

// gallery new <file.html|file.md|file.xlsx> ["<title>"] (./usage.mjs): a Gallery document that is one .html, a Markdown file or a
// blank Excel workbook, at that path (./gallery-file.mjs newGalleryFile: made by the running server, found or started, else written here). A document is named
// by its path alone (0.5.0: no workspace, no slug): a word that names no such file is said with the file to name instead
// (pathNeeded), exit 1, nothing made.

/**
 * The line that says to name the new document's file (in 我的文档 while it is registered, or to be made by the first server) or to
 * add a folder first: a document is always named by its path. Nothing is made then: no folder is made behind the user's back.
 * `got`: the word the command line gave for the file, said first (a path with spaces and no quotes comes as its first piece).
 */
export async function pathNeeded(got = null) {
  // 我的文档 registered, or to be made by the first server (./own-workspace.mjs myDocumentsState: gallery new <its path> starts it).
  const { myDocumentsState } = await import("./own-workspace.mjs");
  const { root: folder, state } = myDocumentsState();
  const title = fileWords(NEW_DESCRIPTION);
  const taken = got ? `Took "${got}" for the file, which does not end in .html, .md or .xlsx (a path with spaces goes in quotes). ` : "";
  if (state === "registered" || state === "coming") return `${taken}Name the new document's file: gallery new "${path.join(folder, `${title}.html`)}" (a .md for Markdown), in My documents or in a folder added with gallery folder add <folder>.`;
  if (state === "old") return `${taken}Name the new document's file: gallery new "<folder>${path.sep}${title}.html" in a folder added with gallery folder add <folder>; My documents (${folder}) is still a workspace of Gallery 0.4: gallery migrate "${folder}" makes it a folder of single .html files first.`;
  return `${taken}No default folder (My documents ${state === "removed" ? "was removed from the sidebar" : "is not in the sidebar"}): name the new document's file in a folder added first, as in gallery folder add <folder>, then gallery new "<folder>${path.sep}${title}.html".`;
}

export async function run(argv) {
  // A Gallery document that is one .html, named by its path (2b: ./gallery-file.mjs), a Markdown file (3d: a .md) or a workbook
  // (.xlsx: bytes no Agent's file tool writes); a file of another format Gallery shows is refused (the Agent writes it).
  const { newGalleryFile } = await import("./gallery-file.mjs");
  const { isBytesName, isTextName, namesFile } = await import("./markdown-docs.mjs");
  // A plain text file's name too (.txt, .json, .yaml…: MF-16c), never made (namesFile's `creating` takes none of it): newGalleryFile
  // says so, as it says of a .csv, with what to do instead (write it with your own tools, then gallery open <file>).
  const first = argv.find((word) => !word.startsWith("-"));
  if (namesFile(first, { creating: true }) || isTextName(first ?? "") || isBytesName(first ?? "")) return newGalleryFile(argv);
  console.error(await pathNeeded(first));
  process.exitCode = 1;
}

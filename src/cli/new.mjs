import path from "node:path";
import { NEW_DESCRIPTION, fileWords } from "../shared/file-language.mjs";

// gallery new <file.html|file.md> ["<title>"] (./usage.mjs): a Gallery document that is one .html, or a Markdown file, at that
// path (./gallery-file.mjs newGalleryFile: made by the running server, found or started, else written here). A document is named
// by its path alone (0.5.0: no workspace, no slug): a word that names no such file is said with the file to name instead
// (pathNeeded), exit 1, nothing made.

/**
 * The line that says to name the new document's file (in 我的文档 while it is registered, or to be made by the first server) or to
 * add a folder first: a document is always named by its path. Nothing is made then: no folder is made behind the user's back.
 */
export async function pathNeeded() {
  // 我的文档 registered, or to be made by the first server (./own-workspace.mjs myDocumentsState: gallery new <its path> starts it).
  const { myDocumentsState } = await import("./own-workspace.mjs");
  const { root: folder, state } = myDocumentsState();
  const title = fileWords(NEW_DESCRIPTION);
  if (state === "registered" || state === "coming") return `Name the new document's file: gallery new "${path.join(folder, `${title}.html`)}" (a .md for Markdown), in My documents or in a folder added with gallery folder add <folder>.`;
  if (state === "old") return `Name the new document's file: gallery new "<folder>${path.sep}${title}.html" in a folder added with gallery folder add <folder>; My documents (${folder}) is still a workspace of Gallery 0.4: gallery migrate "${folder}" makes it a folder of single .html files first.`;
  return `No default folder (My documents ${state === "removed" ? "was removed from the sidebar" : "is not in the sidebar"}): name the new document's file in a folder added first, as in gallery folder add <folder>, then gallery new "<folder>${path.sep}${title}.html".`;
}

export async function run(argv) {
  // A Gallery document that is one .html, named by its path (2b: ./gallery-file.mjs), or a Markdown file (3d: a .md); a file of
  // another format Gallery shows is refused (it makes none of it: the Agent writes it).
  const { newGalleryFile } = await import("./gallery-file.mjs");
  const { isTextName, namesFile } = await import("./markdown-docs.mjs");
  // A plain text file's name too (.txt, .json, .yaml…: MF-16c), never made (namesFile's `creating` takes none of it): newGalleryFile
  // says so, as it says of a .csv, with what to do instead (write it with your own tools, then gallery open <file>).
  const first = argv.find((word) => !word.startsWith("-"));
  if (namesFile(first, { creating: true }) || isTextName(first ?? "")) return newGalleryFile(argv);
  console.error(await pathNeeded());
  process.exitCode = 1;
}

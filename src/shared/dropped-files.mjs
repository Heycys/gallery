import { PICTURE_EXT, extOf, kindOf } from "./import-types.mjs";

// A folder given to the workbench's 导入 (import-pictures, the user's 2026-12-17: 导入框支持直接拖入整个文件夹; docs/workbench.md
// "Import and export"): dropped on the dialog (each item's entry, webkitGetAsEntry, its folders read through: droppedFiles) or
// chosen by 选择文件夹 (an <input webkitdirectory>: each File's webkitRelativePath), its files are uploaded by their paths in it
// (资料/img/点.png), so that the server finds each page's pictures by the path its page names (src/transfer/import.mjs,
// convert/markdown-import.mjs: two pictures of one name in two folders never taken for each other) and each Markdown file is a
// page of its own, as files chosen together are (folderImportSet below says which go).
//   - Passed over as the folder's column passes over them (src/server/folder-scan.mjs skippedName; tests/unit/import-pictures.mjs
//     holds the two lists the same): a dot name (.git, .obsidian, a hidden file), a folder a project's tools fill (node_modules, a
//     build's output…). Never what the person dropped or chose itself (a folder called out, dist, .notes…: read as it is), only
//     what is in it.
//   - At most READ_MOST entries read (a drop of a whole disk ends there, said); at most IMPORT_MOST files uploaded (the server's
//     takeUploads).

/** The folders passed over by their names (src/server/folder-scan.mjs SKIPPED, the same). */
export const PASSED_FOLDERS = Object.freeze(["node_modules", "dist", "build", "out", "target", "_site", "coverage", "vendor", "__pycache__", "venv", "bower_components"]);
const PASSED = new Set(PASSED_FOLDERS);
/** Whether a folder's or a file's name `name` is passed over (a dot name; a folder's of PASSED_FOLDERS). */
export const passedName = (name, folder = false) => String(name).startsWith(".") || (folder && PASSED.has(String(name).toLowerCase()));

/** The most files one import uploads (the folder runtime's takeUploads takes 1000 ids). */
export const IMPORT_MOST = 1000;
/** The most entries a dropped folder is read for. */
export const READ_MOST = 20000;
/** The longest page whose words are looked through for the pictures it names (a longer one: all the folder's pictures go). */
export const TEXT_MOST = 32 * 1024 * 1024;

const PICTURES = new Set(PICTURE_EXT);
/** Whether file name `name` is a picture's, by its extension. */
export const pictureName = (name) => PICTURES.has(extOf(name));

const fileOf = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));
const batchOf = (reader) => new Promise((resolve, reject) => reader.readEntries(resolve, reject));

/**
 * The files of a drop: `entries` (each item's webkitGetAsEntry, taken while the drop event lasted; null for one that is no file)
 * read through, a folder's files by their paths in it ("资料/img/点.png"; a file dropped alone its name), what passedName passes
 * over left out. Resolves to { files: [{ file, path }], folder (a folder among them), over (more than `most` entries: the rest not
 * read) }.
 */
export async function droppedFiles(entries, { most = READ_MOST } = {}) {
  const files = [];
  let folder = false;
  let read = 0;
  let over = false;
  const visit = async (entry, parts) => {
    if (!entry || over) return;
    if (++read > most) {
      over = true;
      return;
    }
    if (entry.isDirectory) {
      folder = true;
      if (parts.length && passedName(entry.name, true)) return; // what was dropped itself is read, whatever its name
      const reader = entry.createReader();
      for (;;) { // readEntries gives a folder's entries a batch at a time (100 in Chrome) until it gives none
        const batch = await batchOf(reader);
        if (!batch.length) break;
        for (const each of batch) await visit(each, [...parts, entry.name]);
        if (over) return;
      }
      return;
    }
    if (!entry.isFile || (parts.length && passedName(entry.name))) return;
    try {
      files.push({ file: await fileOf(entry), path: [...parts, entry.name].join("/") });
    } catch {
      // gone while it was read: left out
    }
  };
  for (const entry of entries) await visit(entry, []);
  return { files, folder, over };
}

/**
 * The files of a folder chosen by 选择文件夹 (an <input webkitdirectory>'s), each by its path in it (webkitRelativePath, the
 * folder's name first), what passedName passes over (a part of its path below the folder chosen, whatever that one's name) left out:
 * [{ file, path }].
 */
export function chosenFolderFiles(list) {
  const files = [];
  for (const file of list) {
    const path = String(file.webkitRelativePath || file.name).replace(/\\/g, "/");
    const parts = path.split("/");
    if (parts.some((part, at) => at > 0 && passedName(part, at < parts.length - 1))) continue;
    files.push({ file, path });
  }
  return files;
}

/**
 * Whether the words of `pages` (Files: Markdown, HTML) name a picture: a test of a picture's path or name (its file's name, as written
 * or %-escaped, anywhere in their words, case aside); every picture where a page is too long to look through (over `textMost`) or
 * cannot be read.
 */
export async function namesIn(pages, textMost = TEXT_MOST) {
  const words = [];
  let every = false;
  for (const page of pages) {
    if (page.size > textMost) {
      every = true;
      break;
    }
    try {
      words.push((await page.text()).toLowerCase());
    } catch {
      every = true;
    }
  }
  return (path) => {
    if (every) return true;
    const name = String(path).slice(String(path).lastIndexOf("/") + 1).toLowerCase();
    const forms = new Set([name, encodeURIComponent(name).toLowerCase(), encodeURI(name).toLowerCase()]);
    return words.some((text) => [...forms].some((form) => text.includes(form)));
  };
}

/**
 * Which of a folder's files (`files`: [{ file, path }], droppedFiles' or chosenFolderFiles') the import is given: every file the
 * import makes a page of (kindOf: Markdown, HTML, Word, PDF…), and each picture a Markdown or HTML file of them names (its file's
 * name, as written or %-escaped, anywhere in its words: the server matches it by its path); no other. A page too long to look
 * through (over TEXT_MOST) takes every picture. Resolves to { chosen: [{ file, path }] (at most `most`: pages first), pages (how
 * many), left (pictures no page names, not given), over (files past `most`, not given) }.
 */
export async function folderImportSet(files, { most = IMPORT_MOST, textMost = TEXT_MOST } = {}) {
  const pages = files.filter((each) => kindOf(each.path));
  const pictures = files.filter((each) => !kindOf(each.path) && pictureName(each.path));
  const named = await namesIn(pages.filter((page) => ["markdown", "html"].includes(kindOf(page.path))).map((page) => page.file), textMost);
  const taken = pictures.filter((each) => named(each.path));
  const all = [...pages, ...taken];
  return { chosen: all.slice(0, most), pages: pages.length, left: pictures.length - taken.length, over: Math.max(0, all.length - most) };
}

/**
 * One thing dropped from the system's file manager on the sidebar's tree (tree-drop, the user's 2026-12-18 item 76: 就像vscode一样;
 * docs/workbench.md "Files dropped into the sidebar"): `entry` (its webkitGetAsEntry, taken while the drop event lasted) read through
 * as it is, nothing passed over (a dot file, a folder a project's tools fill, an empty folder: copied as they are, as VS Code copies
 * them; what no file of the folder may be named the server says, src/server/folder-drop.mjs). Resolves to { name, kind ("file" |
 * "dir"), files: [{ file, path }] (from its own name: "资料/图/点.png"; a file dropped alone its name), dirs: [path] (its folders
 * below it, parents first: "资料/空"), size (its files' bytes), unread: [path] (files or folders that did not read), over (more
 * than `most` entries: the rest not read) }.
 */
export async function droppedTree(entry, { most = READ_MOST } = {}) {
  const files = [];
  const dirs = [];
  const unread = [];
  let size = 0;
  let read = 0;
  let over = false;
  const visit = async (node, parts) => {
    if (over) return;
    if (++read > most) {
      over = true;
      return;
    }
    const here = [...parts, node.name];
    if (node.isDirectory) {
      if (parts.length) dirs.push(here.join("/"));
      const reader = node.createReader();
      for (;;) {
        let batch;
        try {
          batch = await batchOf(reader);
        } catch {
          unread.push(here.join("/"));
          return;
        }
        if (!batch.length) break;
        for (const each of batch) await visit(each, here);
        if (over) return;
      }
      return;
    }
    if (!node.isFile) return;
    try {
      const file = await fileOf(node);
      size += file.size;
      files.push({ file, path: here.join("/") });
    } catch (error) {
      if (!parts.length) throw error; // no upload for a file dropped alone
      unread.push(here.join("/"));
    }
  };
  await visit(entry, []);
  return { name: entry.name, kind: entry.isDirectory ? "dir" : "file", files, dirs, size, unread, over };
}

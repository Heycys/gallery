import fs from "node:fs/promises";
import { commandArguments, RetiredError, UsageError } from "./arguments.mjs";
import { startLines } from "./report-start.mjs";
import { newDocumentFile } from "./own-workspace.mjs";
import { readFolders, realFolderKey } from "../shared/folders.mjs";

// gallery list [<words>...] [--json] (./usage.mjs; 0.5.0: no workspace): the folders in the sidebar (我的文档 first, then each
// folder gallery folder add added) and their files by their path, the one edited last first, 50 a folder (with words, those whose
// path holds one: no file is read for its title, a synced drive would download it), after where 我的文档 and the writing
// preferences are (./report-start.mjs startLines). gallery list <an added folder's path> [<words>...] (any other folder's path is a
// word: MF-16c) and --folder <path or id>: that folder alone, every file (./folder.mjs folderDocuments, folderSections). --json:
// { folders: [{ id, name, path, there, total, totalExact, coverage, documents: [{ path, file, doc, edited, parent? (a subpage's page) }] }] }
// (①: `coverage` what of each folder the read reached, ./folder.mjs folderDocuments; `totalExact` whether `total` is all it holds; the
// text says the folders not read). --tree is gone with the tree (said in one line, exit 1); --all is what this lists anyway.

// The folders' documents (./folder.mjs folderDocuments).
const localFolders = async (options = {}) => {
  const { folderDocuments } = await import("./folder.mjs");
  const found = await folderDocuments(options);
  return Array.isArray(found) ? found : [];
};
// A subpage's `parent`: its page's path (docs/folders.md "Subpages"), none for a document that is no page's.
const foldersJson = (folders) => folders.map(({ id, name, root, there, total, totalExact, coverage, documents }) => ({ id, name, path: root, there, total, totalExact, coverage, documents: documents.map(({ path: relative, file, doc, edited, parent }) => ({ path: relative, file, doc, edited: edited ? new Date(edited).toISOString() : null, ...(parent ? { parent } : {}) })) }));

// gallery list [<words>...] --folder <path or id> [--json]: one folder's documents, every one.
async function listFolder(only, words, { json }) {
  const { FOLDERS_OFF } = await import("./markdown-docs.mjs");
  const { foldersEnabled } = await import("../shared/folders.mjs");
  if (!foldersEnabled()) {
    console.error(`问题：${FOLDERS_OFF}。`);
    process.exitCode = 1;
    return;
  }
  const { folderDocuments, folderSections } = await import("./folder.mjs");
  const found = await folderDocuments({ only, words });
  if (found.refused) {
    console.error(`问题：${found.refused}`);
    process.exitCode = 1;
    return;
  }
  if (json) return void console.log(JSON.stringify({ folders: foldersJson(found) }, null, 2));
  const lines = folderSections(found, { words });
  if (!lines.length) console.log(`本地文件夹「${found[0].name}」里没有路径含有 ${words.split(/\s+/).map((word) => `"${word}"`).join(" 或 ")} 的 Markdown 文件（gallery list --folder ${found[0].id} 列出全部 ${found[0].total} 篇）。`);
  // ①: one it could not read whole is not said empty (its lines say what it did not read).
  else if (!found[0].total && !words && found[0].coverage?.state !== "partial") console.log(`本地文件夹「${found[0].name}」：${found[0].root}（${found[0].id}）里还没有 Markdown 文件。`);
  for (const line of lines) console.log(line);
}

// A word of gallery list that is a folder there but no sidebar column is a word of its files' paths ("docs" of a project's docs/);
// said when it finds nothing, with how to make it a column.
const registeredFolder = (directory) => {
  const key = realFolderKey(directory);
  return readFolders().folders.some((entry) => realFolderKey(entry.root) === key);
};
const isDirectory = (word) => fs.stat(word).then((stat) => stat.isDirectory(), () => false);
const unaddedFolder = async (word) => ((await isDirectory(word)) ? `（${word} 是一个文件夹，但不是侧栏里添加过的：gallery folder add ${word} 把它放进侧栏）` : "");

// The folders in the sidebar and their files, those whose path holds a word.
async function listFolders(positional, options) {
  if (options.has("--tree")) throw new RetiredError("gallery list --tree 在 0.5.0 去掉了：侧栏的一栏就是一个文件夹，gallery list 列出它们和里面的文件，gallery list <文件夹> 列出一个文件夹的全部文件。");
  const words = positional.join(" ").trim();
  const folders = await localFolders({ words });
  if (options.has("--json")) return void console.log(JSON.stringify({ folders: foldersJson(folders) }, null, 2));
  for (const line of await startLines({ reading: true })) console.log(line);
  const { folderSections } = await import("./folder.mjs");
  const lines = folderSections(folders, { most: 50, words });
  if (!folders.length) console.log(`侧栏里还没有文件夹。新建文档：gallery new "${newDocumentFile()}"；把文件夹放进侧栏：gallery folder add <目录>。`);
  else if (!lines.length) console.log(`侧栏的文件夹里没有路径含有 ${words.split(/\s+/).map((word) => `"${word}"`).join(" 或 ")} 的文件（这里只比对路径：找正文用 gallery search ${words}；gallery list 列出全部）。${await unaddedFolder(positional[0])}`);
  for (const line of lines) console.log(line);
}

export async function run(argv) {
  const { positional, options, values } = commandArguments({ options: ["--tree", "--all", "--json"], values: ["--folder"], argv });
  // 3d: a folder named by its path (its first word, a folder there) is --folder's: that folder alone, every file.
  if (!values.has("--folder") && positional.length >= 1 && (await isDirectory(positional[0])) && registeredFolder(positional[0])) {
    if (options.has("--all") || options.has("--tree")) throw new UsageError("A folder's path lists one local folder: not with --all or --tree.");
    return listFolder(positional[0], positional.slice(1).join(" ").trim(), { json: options.has("--json") });
  }
  if (values.has("--folder")) {
    if (options.has("--all") || options.has("--tree")) throw new UsageError("--folder lists one local folder: not with --all or --tree.");
    return listFolder(values.get("--folder"), positional.join(" ").trim(), { json: options.has("--json") });
  }
  return listFolders(positional, options);
}

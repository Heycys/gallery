import path from "node:path";
import { makePlace } from "../core/documents/place.mjs";
import { bareName } from "../formats/registry.mjs";
import { filesNamed } from "../server/folder-scan.mjs";
import { markdownPicture } from "../server/markdown-picture.mjs";
import { bareFolderId } from "../shared/project-id.mjs";
import { safeName } from "../transfer/names.mjs";
import { wordFile } from "../transfer/rich/word.mjs";
import { fileNamed, readMarkdown, viewOptions } from "./markdown-docs.mjs";

// gallery export <file.md> --format docx (./export.mjs): a Markdown file as a Word file, as the workbench's 导出为 Word makes it of
// one (src/server/folder-rich.mjs word): the file as it is saved, read as its page reads it (its view, the folder's dialect), in
// Word's dialect (src/transfer/rich/word.mjs), nothing written of the file. Needs no server. A picture is the file's own by the
// rules its page serves one by (src/server/markdown-picture.mjs: its folder's root the bound, "/…" and an Obsidian embed read from
// the root), none out of it; a .md in no folder is read as one of a folder of its own (the nearest holding .obsidian or .git up,
// else its own).

/**
 * Markdown file `word` (a path, or a folder's address) as a Word file: { file: { name, data, notes } } or { refused } (what to say after
 * 问题：). `files` false: no picture in it (its pictures by their names, the export's --no-files).
 */
export async function markdownWord(word, { files = true } = {}) {
  const doc = await fileNamed(word);
  if (!doc) return { refused: `${word} 不是 Markdown 文件。` };
  if (doc.refused) return { refused: doc.refused };
  if (doc.format && doc.format !== "markdown") return { refused: `${doc.file} 不是 Markdown 文件。` };
  const read = await readMarkdown(doc.file);
  if (!read) return { refused: `读不了 ${doc.file}。` };
  // One its page shows as its raw text (not UTF-8, past 2 MB, or too costly to read as a document): not converted, as the workbench's.
  if (read.problem === "encoding") return { refused: `${doc.file} 不是 UTF-8 编码，不能导出 Word。` };
  const costly = read.problem === "large" ? { large: true } : (await import("../formats/markdown/bounded.mjs")).view(read.text, viewOptions(doc)).costly;
  if (costly) return { refused: `${doc.file} 太大，Gallery 按原文显示它，不能导出 Word（拆成几个小一点的文件就能导出）。` };
  const root = doc.root ?? doc.base;
  const place = makePlace({
    fileId: doc.docId ?? `file-${path.basename(doc.file).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`, folderId: doc.id ? bareFolderId(doc.id) : null,
    sourcePath: doc.file, baseDir: path.dirname(doc.file), resourceRoot: root, locationRevision: "0",
    relativePath: path.relative(root, doc.file).split(path.sep).join("/"),
  });
  const title = bareName(path.basename(doc.file));
  // Its files by name, looked for once each (an Obsidian embed's picture by its name alone).
  const named = new Map();
  const filesCalled = (name) => {
    const key = name.toLowerCase();
    if (!named.has(key)) named.set(key, filesNamed(root, name, { settings: doc.settings ?? {} }));
    return named.get(key);
  };
  const made = await wordFile({
    read: { markdown: { text: read.text, options: viewOptions(doc) } }, place, title, files,
    pictureOf: async (src, { wiki } = {}) => (await markdownPicture({ place, root, dialect: doc.dialect ?? {}, filesCalled }, src, wiki))?.path ?? null,
  });
  return { file: { name: `${safeName(title)}.docx`, data: made.data, notes: made.notes } };
}

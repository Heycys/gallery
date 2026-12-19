import { UPLOAD_ID } from "../transfer/uploads.mjs";
import { nameRefusal } from "./document-lifecycle.mjs";
import { VERSION_STORES } from "./folder-scan.mjs";

// Files and folders of the system dropped into a folder's column of the sidebar (tree-drop, the user's 2026-12-18 item 76: 我把文件拖进
// 左侧的文件树，会自动添加进去，就像vscode一样…不需要提示直接移入即可; docs/folders.md "Files dropped in"). The workbench reads the drop
// (each item's entry, a folder's read through: src/shared/dropped-files.mjs droppedTree), uploads each file as 导入 uploads one
// (/__gallery/transfer/upload, ../transfer/uploads.mjs) and asks the folder's runtime, one dropped thing at a time, to put it in
// (POST /__gallery/folder/drop { dir, items }: ./folder-runtime.mjs dropEntry, the lifecycle's dropIn): a copy, its bytes as they
// came, never converted, never over anything there; one of a name taken named as 创建副本's names are (" 2", " 3": freeName).
// What a request may say, read here (droppedItems), before anything of the disk is touched.

/** The most entries (files and folders) one dropped thing may hold (the workbench reads no more of a dropped folder: READ_MOST). */
export const DROP_MOST = 20000;
/** The most a request's body may be: DROP_MOST entries of a path of PATH_MOST characters, as JSON spells them, and their ids. */
export const DROP_BODY = 24 * 1024 * 1024;
/** The longest path (in characters) below the dropped thing's own name, and the longest name of one of its parts (UTF-8 bytes). */
export const PATH_MOST = 1024;

/**
 * Why `part` (a name of a file or folder in a dropped folder, or the dropped thing's own: `top`) cannot be written as it is, in the
 * reader's words, or null. What no file name holds on Windows or macOS (\ / : * ? " < > |, a control character), a name ending in
 * a dot or a space (Windows takes it for another name), one the system keeps (CON, NUL…), one too long. A dot first is fine below
 * the top (a dropped folder is copied as it is: its .obsidian too); the dropped thing itself with a dot first is one the column would
 * never list, said so (document-lifecycle.mjs nameRefusal's words, a rename's). A version store's own folder (.git, .hg, .svn) is
 * never written (the store's fence, A3).
 */
export function partRefusal(part, { top = false } = {}) {
  if (typeof part !== "string" || !part || part === "." || part === "..") return "名字不能是空的";
  if (VERSION_STORES.has(part.toLowerCase())) return "这是版本库自己的文件夹（例如 .git），Gallery 不往里写";
  if (/\u007f/.test(part)) return nameRefusal("\u0000");
  const why = nameRefusal(part);
  if (why && !top && part.startsWith(".") && Buffer.byteLength(part) <= 240 && nameRefusal(part.replace(/^\.+/, "")) === null) return null;
  return why;
}

/**
 * What a drop's request asks for (`items`: [{ path, upload } | { path, dir: true }], each path posix from the dropped thing's own
 * name: "周报.md", "资料/图/点.png", "资料/空"), read: { name (the dropped thing's), kind ("file" | "dir"), files: [{ path (below
 * it), upload }], dirs: [path below it] (every folder in it, the empty ones among them, parents first), left: [{ path (from its
 * own name), why }] (what of it cannot be written as it is named: never written, said) } or { error } (no list, not one dropped
 * thing, a path that leads out or is no path, an upload's id twice: the whole refused, nothing written; { error: "name", why }: the
 * dropped thing's own name one no file of the folder may have, partRefusal's top).
 */
export function droppedItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > DROP_MOST) return { error: "items" };
  const rows = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.path !== "string") return { error: "items" };
    const parts = item.path.split("/");
    if (item.path.length > PATH_MOST + 255 || parts.some((part) => !part || part === "." || part === "..")) return { error: "path" };
    const dir = item.dir === true;
    if (dir === (item.upload !== undefined)) return { error: "items" };
    if (!dir && (typeof item.upload !== "string" || !UPLOAD_ID.test(item.upload))) return { error: "upload" };
    rows.push({ parts, dir, upload: item.upload });
  }
  const name = rows[0].parts[0];
  if (rows.some((row) => row.parts[0] !== name)) return { error: "one" };
  const named = partRefusal(name, { top: true });
  if (named) return { error: "name", why: named };
  const single = rows.length === 1 && rows[0].parts.length === 1 && !rows[0].dir;
  const kind = single ? "file" : "dir";
  if (!single && rows.some((row) => row.parts.length === 1 && !row.dir)) return { error: "one" }; // the dropped name both a file and a folder
  const ids = new Set();
  for (const row of rows) {
    if (row.upload === undefined) continue;
    if (ids.has(row.upload)) return { error: "upload" };
    ids.add(row.upload);
  }
  const left = [];
  const dirs = new Set();
  const files = [];
  // A path below the dropped thing that cannot be written as named: it and what is below it left out (said once, by its own path).
  const refusedBelow = new Map(); // path below that cannot be -> why
  const refusedAt = (parts) => {
    for (let at = 1; at < parts.length; at++) {
      const below = parts.slice(1, at + 1).join("/");
      if (refusedBelow.has(below)) return true;
      const why = partRefusal(parts[at]);
      if (why) {
        refusedBelow.set(below, why);
        left.push({ path: parts.slice(0, at + 1).join("/"), why });
        return true;
      }
    }
    return false;
  };
  for (const row of rows) {
    if (refusedAt(row.parts)) continue;
    const below = row.parts.slice(1);
    // The folders on its way (and a folder of its own), parents first.
    const upTo = row.dir ? below.length : below.length - 1;
    for (let at = 1; at <= upTo; at++) dirs.add(below.slice(0, at).join("/"));
    if (!row.dir) files.push({ path: below.join("/"), upload: row.upload });
  }
  if (kind === "dir" && files.some((file) => file.path.length > PATH_MOST)) return { error: "path" };
  const ordered = [...dirs].sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : a > b ? 1 : 0));
  return { name, kind, files: kind === "file" ? [{ path: "", upload: rows[0].upload }] : files, dirs: ordered, left };
}

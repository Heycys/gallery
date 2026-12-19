import fs from "node:fs/promises";
import path from "node:path";
import { systemTrash } from "./system-trash.mjs";
import { saying } from "../shared/i18n/index.mjs";

// The workbench sends its per-item limit in MiB. Existing callers that explicitly
// use the system-bin flow (no preference, or zero) retain their previous behavior.
// Count a page and its subpages together. Do not follow links or read file contents.
export async function fitsGallery(limitMB, ...targets) {
  if (!Number.isSafeInteger(limitMB) || limitMB <= 0 || limitMB > 1024) return false;
  let left = limitMB * 1024 * 1024;
  const pending = [...targets];
  while (pending.length) {
    const file = pending.pop();
    const stat = await fs.lstat(file);
    if (stat.isDirectory()) {
      for (const name of await fs.readdir(file)) pending.push(path.join(file, name));
    } else {
      left -= stat.size;
      if (left < 0) return false;
    }
  }
  return true;
}

// Keep the entry, its recovery metadata and all its contents together. An OS
// restore to the previous location makes the complete entry visible again.
// Never fall back to unlinking it if the system refuses or its answer is lost.
export async function releaseTrashEntry(directory, bin = systemTrash()) {
  const result = await bin.put(directory).catch(() => null);
  if (result?.ok) return [200, { ok: true, where: "system" }];
  const remains = await fs.lstat(directory).then(() => true, () => false);
  const message = remains ? "系统回收站无法接收，此项仍保留在 Gallery 回收区。" : "无法确认移动结果，请检查系统回收站。";
  return [409, { ok: false, reason: "recycle", ...saying(message) }];
}

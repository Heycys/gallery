import path from "node:path";
import { folderKey } from "./folders.mjs";
import { said } from "./i18n/index.mjs";
import { defaultFolderPath } from "./places.mjs";

/**
 * What folderRefusal's `overlap` (./folders.mjs) says to the user, on the card and by the command: which of the two folders is inside
 * the other, and that taking off the column there is first brings its documents' history and annotations along (docs/folders.md "One
 * folder inside another"). `said`'s { message, text, values }; the default folder by its column's name, 我的文档.
 */
export function overlapSaid({ other, root, count = 1 }) {
  const name = path.basename(root) || root;
  const mine = folderKey(root) === folderKey(defaultFolderPath());
  if (other === "around") {
    return mine ? said("它已经在「我的文档」那一栏里了。想单独占一栏，先移除「我的文档」再添加，历史版本和批注会跟过来")
      : said("它已经在「{0}」那一栏里了。想单独占一栏，先移除「{0}」再添加，历史版本和批注会跟过来", name);
  }
  if (count > 1) return said("它里面有 {0} 个文件夹已经单独添加了。先移除那几栏再添加，历史版本和批注会跟过来", count);
  return mine ? said("「我的文档」已经单独添加了。先移除那一栏再添加，历史版本和批注会跟过来") : said("「{0}」已经单独添加了。先移除那一栏再添加，历史版本和批注会跟过来", name);
}

import { readFileSync } from "node:fs";
import path from "node:path";

// A folder's old materials folded away (排查记录 3.1, 03 §1; docs/folders.md "What the migration left"): what the reader said of
// the files a migration left in this folder (../migrations/leftovers.mjs leftoversIn), kept in the folder's data folder,
// <data>/folders/<folder id>/leftovers.json, never the user's folder:
//
//   { version: 1, state: "hidden" | "shown", at, migrations: [ids], files: [paths relative to the folder's root, posix] }
//
// none: not said yet (the column's card offers it once); "hidden": 收起来, the files listed then left out where the column lists
// (the tree, its folders and counts, 搜索文档, "@", quick open, gallery folder list), never where a file is read (a link, a
// page's picture or data, its history, opening it by its path: the view filter's rule, as 显示的格式's); "shown": the reader said
// 不用, or turned it off in 文件夹设置…: nothing left out, the card not offered again. The list is the one the reader was
// offered, kept as it was: a file new to the place is in none, whatever folder it is in.

/** The file in the folder's data folder. */
export const LEFTOVERS_STATE = "leftovers.json";
/** The states a folder's file may say (none: not said yet). */
export const LEFTOVER_STATES = Object.freeze(["hidden", "shown"]);
/** The most paths kept (the walk's LEFTOVERS_MOST). */
const MOST = 20_000;

/** What the folder whose data folder is `state` said: { state: "hidden" | "shown" | null, files, migrations, at }. Read now. */
export function readLeftovers(state) {
  try {
    const value = JSON.parse(readFileSync(path.join(state, LEFTOVERS_STATE), "utf8"));
    if (!LEFTOVER_STATES.includes(value?.state)) return { state: null, files: [], migrations: [], at: null };
    return {
      state: value.state,
      files: Array.isArray(value.files) ? value.files.filter((each) => typeof each === "string" && each && !each.startsWith("/") && !each.split("/").includes("..")).slice(0, MOST) : [],
      migrations: Array.isArray(value.migrations) ? value.migrations.filter((each) => typeof each === "string") : [],
      at: typeof value.at === "string" ? value.at : null,
    };
  } catch {
    return { state: null, files: [], migrations: [], at: null };
  }
}

/** The text of the file for `state` ("hidden" with `files`, or "shown"). */
export const leftoversText = ({ state, files = [], migrations = [] }) => `${JSON.stringify({ version: 1, state, at: new Date().toISOString(), migrations, files: state === "hidden" ? files.slice(0, MOST) : [] }, null, 1)}\n`;

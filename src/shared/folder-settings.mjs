import fs from "node:fs/promises";
import path from "node:path";
import { checkFormats } from "./custom-formats.mjs";
import { writeAtomic } from "./files.mjs";
import { DEFAULT_SETTINGS, SETTINGS_FILE, folderSettings, folderStateDirectory, hiddenOf } from "./folders.mjs";

// What a change of a folder's settings (文件夹设置…, docs/folders.md "The settings") may say and how settings.json is written with it: one
// rule for the folder's runtime in a server (src/server/folder-runtime.mjs changeSettings) and for gallery folder settings with none
// running (src/cli/folder-settings.mjs).

/**
 * The change `body` asks ({ attachments?, exclude?, gitignore?, remoteImages?, trust?, formats?, hidden?, subpages? }) of a folder whose
 * settings are `settings` (folderSettings'): { change } as settings.json takes it, or { refused: [the key, what is wrong] } (a text, or
 * said()'s shape where the formats' rules say it: ./custom-formats.mjs).
 */
export function settingsChange(body, settings) {
  const change = {};
  const refused = (key, message) => ({ refused: [key, message] });
  if (body.attachments !== undefined) {
    const value = typeof body.attachments === "string" ? body.attachments.trim().replaceAll("\\", "/") : null;
    if (value === null || value.length > 500 || value.split("/").includes("..") || path.isAbsolute(value) && !value.startsWith("/")) return refused("attachments", "附件位置要写文件夹里的路径");
    change.attachments = value;
  }
  if (body.exclude !== undefined) {
    if (!Array.isArray(body.exclude) || body.exclude.some((each) => typeof each !== "string" || each.length > 500)) return refused("exclude", "排除的路径不对");
    change.exclude = body.exclude.map((each) => each.trim()).filter(Boolean).slice(0, 200);
  }
  if (body.gitignore !== undefined) change.gitignore = body.gitignore === true;
  if (body.remoteImages !== undefined) change.remoteImages = body.remoteImages !== false;
  if (body.trust !== undefined) {
    if (body.trust !== "restricted" && body.trust !== "trusted") return refused("trust", "信任只能是受限或信任");
    change.trust = body.trust;
  }
  if (body.formats !== undefined) {
    const checked = checkFormats(body.formats);
    if (!checked.formats) return refused("formats", checked.problem);
    change.formats = checked.formats;
  }
  const formatsNow = change.formats ?? settings.formats ?? [];
  if (body.hidden !== undefined) {
    if (!Array.isArray(body.hidden) || body.hidden.some((each) => typeof each !== "string") || hiddenOf(body.hidden, formatsNow).length !== new Set(body.hidden).size) return refused("hidden", "要隐藏的格式不对");
    change.hidden = hiddenOf(body.hidden, formatsNow);
  }
  if (body.subpages !== undefined) {
    if (typeof body.subpages !== "boolean") return refused("subpages", "子页面的开关只能是开或关");
    change.subpages = body.subpages;
  }
  return { change };
}

/** settings.json's text with `change` (settingsChange's) in it, the rest of `stored` (what it says now, or anything that is no such thing) kept. */
export function settingsText(stored, change) {
  const next = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {}), ...change };
  if (change.formats && Array.isArray(next.hidden)) next.hidden = hiddenOf(next.hidden.filter((each) => typeof each === "string"), change.formats); // a format gone: no longer hidden
  if (next.attachments === "") delete next.attachments;
  if (next.subpages !== false) delete next.subpages; // on, the default: never written
  delete next.newFormat; // the kind 新建's ＋ made last, kept by 0.5.0's earlier builds: no longer read (MF-17), dropped as the file is written
  return `${JSON.stringify(next, null, 2)}\n`;
}

/** Folder `id`'s settings changed by `body` with no server running: { settings } as they are now, or { refused } as settingsChange's. */
export async function changeFolderSettings(id, body) {
  const { change, refused } = settingsChange(body, folderSettings(id));
  if (refused) return { refused };
  const file = path.join(folderStateDirectory(id), SETTINGS_FILE);
  const text = await fs.readFile(file, "utf8").catch(() => null);
  let stored = null;
  try {
    stored = JSON.parse(text);
  } catch {}
  await fs.mkdir(path.dirname(file), { recursive: true });
  if (!await writeAtomic(file, settingsText(stored, change), { expect: text })) return { refused: ["changed", "设置刚被别处改过，再运行一次"] };
  return { settings: folderSettings(id) };
}

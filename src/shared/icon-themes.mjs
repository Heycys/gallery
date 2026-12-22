import { readFileSync, readdirSync, statSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "./files.mjs";
import { globalPlaces } from "./gallery-paths.mjs";
import { refusal, said } from "./i18n/index.mjs";
import { iconThemeMatcher } from "./icon-theme-match.mjs";
import { SETTINGS_MARK, globalFolderFor } from "./places.mjs";

// The file icon themes (设置 › 组件列表 › 文件图标; docs/workbench.md "File icon themes"): Gallery's own icons, a theme of its own
// named 「Gallery 原生」 (NATIVE_THEME, never a folder), and the themes imported from VS Code extensions (src/server/icon-themes.mjs
// reads a .vsix), each a folder of the asset folder's icon-themes/ (~/.gallery/icon-themes/<id>/: the user's, carried with them):
// its theme.json (THEME_FILE, this module's record, below) and the pictures its icons name, under icons/ by their path in the
// extension. Which one is used is the user's setting, `iconTheme` in the data folder's settings.json (none, or one no folder holds
// any more: Gallery 原生), which the server polls (src/server/watch.mjs watchGlobalPlaces): a change by gallery icon-theme reaches
// every open workbench as one by its own switch does. One theme at a time. Gallery ships one theme, Material Icon Theme, which a
// server's first start imports once (src/server/icon-themes.mjs installShippedIconThemes, recorded in SHIPPED_FILE): imported, not used.
//
// theme.json: { gallery: "icon-theme", version: 1, id, label, extension: { id, name, displayName, publisher, version }, theme
// (the id the extension gives it), source (the file it was imported from, its name), imported (ISO time), stamp (of its icons:
// what the workbench caches them by), icons: { <definition>: "icons/…" } (the definitions with a picture), associations: { dark,
// light, highContrast } (the theme's associations as it wrote them: file, folder, folderExpanded, folderNames, folderNamesExpanded,
// rootFolder…, fileExtensions, fileNames, languageIds), uncovered: { fonts, masks, missing, script, generated } (what it holds that
// is not shown: icons drawn with a font character, icons with a mask alone, pictures named and not in the package, whether the
// extension runs a script of its own) }.

/** Gallery's own icons, as a theme: always first in the list, used where nothing else is chosen. */
export const NATIVE_THEME = "gallery";
/** The folder of the imported themes in the asset folder. */
export const ICON_THEMES_FOLDER = "icon-themes";
/** A theme's record in its folder. */
export const THEME_FILE = "theme.json";
/**
 * The record, in the folder of the imported themes, of the themes Gallery ships that a start has put there once
 * (src/server/icon-themes.mjs installShippedIconThemes): a dot name, no theme's folder.
 */
export const SHIPPED_FILE = ".shipped.json";
/** What an imported theme's id is: lower-case letters, digits, ".", "_", "-" (its folder's name). */
export const THEME_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
/** The key of the choice in the data folder's settings.json. */
export const ICON_THEME_SETTING = "iconTheme";
/** The pictures a theme's icon may be: by their extension. */
export const ICON_PICTURES = [".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp"];
/** The associations a theme's section may hold (its other keys are passed over). */
export const ASSOCIATIONS = ["file", "folder", "folderExpanded", "rootFolder", "rootFolderExpanded", "folderNames", "folderNamesExpanded", "rootFolderNames", "rootFolderNamesExpanded", "fileExtensions", "fileNames", "languageIds"];

/** The folder of the imported themes (`places`: shared/gallery-paths.mjs globalPlaces'). */
export const iconThemesDirectory = (places = globalPlaces()) => path.join(places.assets, ICON_THEMES_FOLDER);

const isTable = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Theme `id`'s record (theme.json), or null where it is not there or does not read as one. */
export function readThemeRecord(id, places = globalPlaces()) {
  if (typeof id !== "string" || !THEME_ID.test(id) || id === NATIVE_THEME) return null;
  try {
    const record = JSON.parse(readFileSync(path.join(iconThemesDirectory(places), id, THEME_FILE), "utf8").replace(/^\uFEFF/, ""));
    if (!isTable(record) || record.gallery !== "icon-theme" || record.id !== id || !isTable(record.icons) || !isTable(record.associations)) return null;
    return record;
  } catch {
    return null;
  }
}

/** The imported themes' records, the first imported first. */
export function listThemeRecords(places = globalPlaces()) {
  let names = [];
  try {
    names = readdirSync(iconThemesDirectory(places), { withFileTypes: true }).filter((entry) => entry.isDirectory() && THEME_ID.test(entry.name)).map((entry) => entry.name);
  } catch {}
  return names.map((id) => readThemeRecord(id, places)).filter(Boolean).sort((a, b) => String(a.imported).localeCompare(String(b.imported)) || a.id.localeCompare(b.id));
}

// The data folder's settings.json as an object ({} for none), or null where it is there and reads as no JSON object (nothing is
// written over a file another part of Gallery could not read either: src/server/default-folder.mjs settingsOf's rule).
function settingsOf(text) {
  if (text === null) return {};
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, ""));
    return isTable(value) ? value : null;
  } catch {
    return null;
  }
}

/** The theme the settings name (NATIVE_THEME where they name none), whether it is there or not. */
export function chosenIconTheme(places = globalPlaces()) {
  let text = null;
  try {
    text = readFileSync(places.settings, "utf8");
  } catch {}
  const value = settingsOf(text)?.[ICON_THEME_SETTING];
  return typeof value === "string" && (value === NATIVE_THEME || THEME_ID.test(value)) ? value : NATIVE_THEME;
}

/**
 * The theme in use: { id, stamp } (Gallery 原生: stamp ""), and `missing`, the theme the settings name where its folder is gone
 * or does not read (Gallery 原生 shows then).
 */
export function currentIconTheme(places = globalPlaces()) {
  const chosen = chosenIconTheme(places);
  if (chosen === NATIVE_THEME) return { id: NATIVE_THEME, stamp: "" };
  const record = readThemeRecord(chosen, places);
  return record ? { id: record.id, stamp: String(record.stamp ?? "") } : { id: NATIVE_THEME, stamp: "", missing: chosen };
}

/**
 * Use theme `id` (NATIVE_THEME: Gallery's own icons, the setting taken away): written into settings.json, the rest of it as it was
 * (read, changed and written whole, again when another wrote it meanwhile). A theme that is not there is refused; so is a
 * settings.json that is there and reads as no JSON object (left as it is).
 */
export async function chooseIconTheme(id, places = globalPlaces()) {
  if (id !== NATIVE_THEME && !readThemeRecord(id, places)) throw refusal(said("没有这套文件图标：{0}", String(id)), { code: "missing" });
  const file = places.settings;
  for (let tries = 0; tries < 5; tries++) {
    const text = await fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    const value = settingsOf(text);
    if (!value) throw refusal(said("{0} 读不出来：改好这个文件后再试", file), { code: "settings" });
    const next = { ...(text === null ? SETTINGS_MARK : {}), ...value };
    if (id === NATIVE_THEME) delete next[ICON_THEME_SETTING];
    else next[ICON_THEME_SETTING] = id;
    if (text !== null && JSON.stringify(next) === JSON.stringify(value)) return;
    await globalFolderFor(file);
    if (await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`, { expect: text })) return;
  }
  throw refusal(said("{0} 刚刚被改过：再试一次", file), { code: "settings" });
}

/** Take theme `id` away (its folder), Gallery 原生 used in its place where it was the one in use. Resolves to whether it was there. */
export async function removeIconTheme(id, places = globalPlaces()) {
  if (id === NATIVE_THEME) throw refusal(said("Gallery 原生是自带的，不能移除"), { code: "native" });
  if (typeof id !== "string" || !THEME_ID.test(id)) throw refusal(said("没有这套文件图标：{0}", String(id)), { code: "missing" });
  const folder = path.join(iconThemesDirectory(places), id);
  const there = await fs.stat(folder).then((stat) => stat.isDirectory(), () => false);
  if (chosenIconTheme(places) === id) await chooseIconTheme(NATIVE_THEME, places);
  if (there) await fs.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  return there;
}

/** What the list says of a theme: { id, label, builtin, version, extension, source, imported, icons (how many), uncovered }. */
export function themeSummary(record) {
  if (!record) return { id: NATIVE_THEME, label: "Gallery 原生", builtin: true };
  return {
    id: record.id, label: record.label, builtin: false, version: record.extension?.version ?? null,
    extension: record.extension ?? null, source: record.source ?? null, imported: record.imported ?? null,
    icons: Object.keys(record.icons).length, uncovered: isTable(record.uncovered) ? record.uncovered : {},
  };
}

/**
 * The list 设置 › 组件列表 › 文件图标 shows and gallery icon-theme list prints: { themes (Gallery 原生 first; an imported one with its preview,
 * the url of its icon of a Markdown file, which its row shows), current, missing? }.
 */
export function iconThemeList(places = globalPlaces()) {
  const current = currentIconTheme(places);
  return {
    themes: [themeSummary(null), ...listThemeRecords(places).map((record) => {
      const page = pageTheme(record.id, places);
      return { ...themeSummary(record), preview: page ? iconThemeMatcher(page)({ name: "notes.md" }) : null };
    })],
    current: current.id,
    stamp: current.stamp,
    ...(current.missing ? { missing: current.missing } : {}),
  };
}

/** Where the workbench reads theme `id`'s pictures (the app host's route, src/server/app-routes.mjs), its stamp keeping them for good. */
export const iconUrl = (id, file, stamp) => `/__gallery/icon-themes/${encodeURIComponent(id)}/${file.split("/").map(encodeURIComponent).join("/")}?v=${encodeURIComponent(stamp)}`;

// A section of associations as the matcher reads it (shared/icon-theme-match.mjs): the known keys, each a name or a table of names.
const sectionOf = (section) => {
  if (!isTable(section)) return null;
  const out = {};
  for (const key of ASSOCIATIONS) {
    const value = section[key];
    if (typeof value === "string" && value) out[key] = value;
    else if (isTable(value)) out[key] = Object.fromEntries(Object.entries(value).filter(([name, icon]) => name && typeof icon === "string" && icon));
  }
  return out;
};

/**
 * Theme `id` as the workbench draws it (src/workbench/app/state/iconTheme.ts with shared/icon-theme-match.mjs): { id, label, stamp,
 * icons: { <definition>: <its picture's url> }, dark (the base section), light (the light one, or null) }; null for Gallery 原生
 * and for a theme that is not there.
 */
export function pageTheme(id, places = globalPlaces()) {
  const record = readThemeRecord(id, places);
  if (!record) return null;
  const stamp = String(record.stamp ?? "");
  const icons = Object.fromEntries(Object.entries(record.icons).filter(([, file]) => typeof file === "string").map(([definition, file]) => [definition, iconUrl(id, file, stamp)]));
  return { id, label: record.label, stamp, icons, dark: sectionOf(record.associations.dark) ?? {}, light: sectionOf(record.associations.light) };
}

/**
 * The file a theme's picture is (`id` its folder, `relative` its path there as the route has it: "icons/markdown.svg"), or null where
 * it is none: the theme is not there, the path leaves its folder or is not one of its pictures (theme.json itself is never served).
 */
export function themePicture(id, relative, places = globalPlaces()) {
  if (typeof id !== "string" || !THEME_ID.test(id) || id === NATIVE_THEME || typeof relative !== "string") return null;
  const parts = relative.split("/");
  if (parts.length < 2 || parts[0] !== "icons" || parts.some((part) => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) return null;
  if (!ICON_PICTURES.includes(path.extname(relative).toLowerCase())) return null;
  const folder = path.join(iconThemesDirectory(places), id);
  const file = path.join(folder, ...parts);
  if (!file.startsWith(folder + path.sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

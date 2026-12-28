import { createHash, randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { packsSkipped } from "../shared/block-packs.mjs";
import { writeAtomic } from "../shared/files.mjs";
import { globalPlaces } from "../shared/gallery-paths.mjs";
import { refusal, said } from "../shared/i18n/index.mjs";
import { processRuns } from "../shared/server-record.mjs";
import { ASSOCIATIONS, ICON_PICTURES, NATIVE_THEME, SHIPPED_FILE, THEME_FILE, THEME_ID, chooseIconTheme, currentIconTheme, iconThemeList, iconThemesDirectory, listThemeRecords, pageTheme, readThemeRecord, removeIconTheme } from "../shared/icon-themes.mjs";
import { shippedIconThemesDirectory } from "../shared/paths.mjs";
import { openZip } from "../transfer/zip.mjs";

// Importing a file icon theme of VS Code's (设置 › 组件列表 › 文件图标's 导入, gallery icon-theme import; docs/workbench.md "File icon
// themes"): a .vsix (a zip whose extension/package.json is the extension's), a zip of an extension's folder, or the folder itself (an
// extension VS Code installed: ~/.vscode/extensions/<publisher>.<name>-<version>/). Only its resources are read, never its code:
// package.json's contributes.iconThemes, each theme's JSON (comments and trailing commas as VS Code allows them), and the pictures its
// iconDefinitions name (iconPath: an SVG, PNG, JPEG, GIF or WebP). What it holds that Gallery does not draw is counted, said and kept in
// its record (shared/icon-themes.mjs): an icon drawn with a font character (fontCharacter) or a mask alone (iconMaskPath), a picture
// named and not in the package, and a theme whose JSON the package does not hold (one an extension's script writes when it runs:
// Gallery runs none). A theme is written whole into a folder of its own of the asset folder's icon-themes/ (a staged folder renamed
// into place: a theme imported again is replaced, its id kept), and the choice of the theme in use is left as it was (imported, not
// used: `use` uses the first one too).
// Its id: the id the extension gives the theme (lower case; letters, digits, ".", "_", "-"); another extension's theme of that id
// there already, <publisher>.<id>. Gallery 原生's id ("gallery") is never one.
// The theme Gallery ships is put there by a server of its own accord, once it listens (bringShippedIconThemes, below): a theme is
// seen by none before it is whole, whatever ends the program half way, and one that another put there meanwhile stays.

const MAX_PACKAGE = 64 * 1024 * 1024; // the .vsix, or the zip
const MAX_JSON = 16 * 1024 * 1024; // package.json, a theme's JSON
const MAX_ICON = 2 * 1024 * 1024; // a picture
const MAX_ICONS = 20000;
const MAX_TOTAL = 256 * 1024 * 1024; // the pictures together
// The pictures written at once: as many as a folder's levels are read at once (./file-threads.mjs), so that a server's other four
// threads stay free for what its pages ask meanwhile. One at a time, each waited for a turn on the processor (1,264 files: 0.8 s on
// an idle computer, 4.5 on a busy one, more than a minute at worst).
const WRITES_AT_ONCE = 8;
// The pictures read of a package in one go: then what else waits for the thread has its turn.
const READ_IN_A_GO = 64;

const isTable = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** JSON with comments and trailing commas (VS Code's own parser takes both in a theme's file), read as JSON: throws where it is not. */
export function readJsonc(text) {
  text = text.replace(/^\uFEFF/, "");
  let out = "";
  // Where the last comma outside a string was written into `out` (-1: none since a value): taken out when a } or ] follows it.
  let comma = -1;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === '"') {
      let end = at + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      out += text.slice(at, end + 1);
      at = end;
      comma = -1;
    } else if (char === "/" && text[at + 1] === "/") {
      while (at < text.length && text[at] !== "\n") at++;
      out += "\n";
    } else if (char === "/" && text[at + 1] === "*") {
      const end = text.indexOf("*/", at + 2);
      at = end < 0 ? text.length : end + 1;
      out += " ";
    } else if (char === ",") {
      comma = out.length;
      out += char;
    } else if (char === "}" || char === "]") {
      if (comma >= 0) out = out.slice(0, comma) + out.slice(comma + 1);
      out += char;
      comma = -1;
    } else {
      if (!/\s/.test(char)) comma = -1;
      out += char;
    }
  }
  return JSON.parse(out);
}

// A path a package names (a theme's path, an icon's iconPath) joined to the folder it is read from (`base`, "" the extension's root),
// as a path of the extension's ("dist/../icons/a.svg" → "icons/a.svg"), or null where it leaves the extension or names no file.
export function packagePath(base, reference) {
  if (typeof reference !== "string" || !reference.trim() || /^[a-z][a-z0-9+.-]*:/i.test(reference) || reference.includes("\0")) return null;
  const joined = path.posix.normalize(path.posix.join(base || ".", reference.trim().replace(/\\/g, "/")));
  if (joined === "." || joined.startsWith("../") || joined === ".." || path.posix.isAbsolute(joined)) return null;
  // A name no system writes as a file's (a stream of NTFS "a.svg:x", a Windows device's characters): none of the extension's.
  if (/[:*?"<>|]/.test(joined)) return null;
  return joined.replace(/^\.\//, "");
}

// What a package is read through: { read(name) → its bytes, null where it is not there; close() }, `name` a path of the extension's.
async function zipPackage(file) {
  const zip = openZip(file);
  const names = new Map(zip.entries.map((entry) => [entry.name, entry]));
  const manifest = ["extension/package.json", "package.json"].find((name) => names.has(name))
    ?? zip.entries.map((entry) => entry.name).find((name) => /^[^/]+\/package\.json$/.test(name));
  if (!manifest) {
    zip.close();
    throw refusal(said("这不是 VS Code 扩展：压缩包里没有 extension/package.json"), { code: "package" });
  }
  const prefix = manifest.slice(0, -"package.json".length);
  return {
    async read(name, limit) {
      const entry = names.get(prefix + name);
      if (!entry) return null;
      if (entry.size > limit) throw refusal(said("{0} 太大了", name), { code: "size" });
      return zip.read(entry);
    },
    close: () => zip.close(),
  };
}

function folderPackage(folder) {
  const root = realpathSync.native(folder);
  const base = ["package.json", "extension/package.json"].map((name) => path.join(root, ...name.split("/"))).find((file) => {
    try {
      return realpathSync.native(file) && true;
    } catch {
      return false;
    }
  });
  if (!base) throw refusal(said("这不是 VS Code 扩展：文件夹里没有 package.json"), { code: "package" });
  const own = path.dirname(base);
  return {
    async read(name, limit) {
      const file = path.join(own, ...name.split("/"));
      let real;
      try {
        real = realpathSync.native(file);
      } catch {
        return null;
      }
      // A link inside the extension leading out of it is not the extension's.
      if (real !== root && !real.startsWith(root + path.sep)) return null;
      const stat = await fs.stat(real).catch(() => null);
      if (!stat?.isFile()) return null;
      if (stat.size > limit) throw refusal(said("{0} 太大了", name), { code: "size" });
      return fs.readFile(real);
    },
    close() {},
  };
}

// What the package's words say where package.json writes "%key%" (package.nls.json: the extension's English).
const localized = (value, nls) => {
  if (typeof value !== "string") return null;
  const key = /^%(.+)%$/.exec(value)?.[1];
  return key && typeof nls?.[key] === "string" ? nls[key] : value;
};

// A section of a theme's associations kept as it wrote them: the keys Gallery reads (shared/icon-themes.mjs ASSOCIATIONS).
const associationsOf = (section) => {
  if (!isTable(section)) return null;
  const out = {};
  for (const key of ASSOCIATIONS) {
    const value = section[key];
    if (typeof value === "string" && value) out[key] = value;
    else if (isTable(value)) out[key] = Object.fromEntries(Object.entries(value).filter(([name, icon]) => name && typeof icon === "string" && icon));
  }
  return out;
};

// An id made of `text`: lower case, what THEME_ID holds ("Material Icon Theme" → "material-icon-theme"), or "" for none.
const idOf = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 80);

/**
 * One theme of the package read: { theme: its record (shared/icon-themes.mjs THEME_FILE), pictures: Map(<its folder's path> → bytes) },
 * or { skipped: why } (said()).
 */
async function readTheme(pack, contribution, { extension, nls, script, source, signal }) {
  const name = localized(contribution?.label, nls) || String(contribution?.id ?? "");
  const where = packagePath("", contribution?.path);
  if (!where) return { skipped: said("「{0}」的 path 不对", name) };
  const bytes = await pack.read(where, MAX_JSON);
  // Written by its extension's script as it runs (no file in the package): what Gallery does not run.
  if (!bytes) return { skipped: said("「{0}」的图标清单 {1} 不在扩展包里：它由扩展运行时的脚本生成，Gallery 不运行扩展的代码", name, where), generated: true };
  let document;
  try {
    document = readJsonc(bytes.toString("utf8"));
  } catch (error) {
    return { skipped: said("「{0}」的图标清单读不出来：{1}", name, error.message) };
  }
  if (!isTable(document) || !isTable(document.iconDefinitions)) return { skipped: said("「{0}」的图标清单没有 iconDefinitions", name) };
  const base = path.posix.dirname(where);
  const icons = {};
  const pictures = new Map();
  const uncovered = { fonts: 0, masks: 0, missing: 0, script };
  let total = 0;
  for (const [definition, value] of Object.entries(document.iconDefinitions)) {
    if (!isTable(value)) continue;
    if (typeof value.iconPath !== "string") {
      if (typeof value.iconMaskPath === "string") uncovered.masks++;
      else if (value.fontCharacter !== undefined) uncovered.fonts++;
      continue;
    }
    const file = packagePath(base, value.iconPath);
    if (!file || !ICON_PICTURES.includes(path.posix.extname(file).toLowerCase())) {
      uncovered.missing++;
      continue;
    }
    const kept = `icons/${file}`;
    if (!pictures.has(kept)) {
      if (pictures.size >= MAX_ICONS) throw refusal(said("图标太多了（超过 {0} 个）", MAX_ICONS), { code: "size" });
      if (pictures.size % READ_IN_A_GO === READ_IN_A_GO - 1) await new Promise((resolve) => setImmediate(resolve));
      signal?.throwIfAborted();
      const data = await pack.read(file, MAX_ICON).catch((error) => (error.code === "size" ? null : Promise.reject(error)));
      if (!data) {
        uncovered.missing++;
        continue;
      }
      total += data.length;
      if (total > MAX_TOTAL) throw refusal(said("图标加起来太大了"), { code: "size" });
      pictures.set(kept, data);
    }
    icons[definition] = kept;
  }
  if (Object.keys(icons).length === 0) return { skipped: said("「{0}」没有能显示的图片图标（字体图标还不支持）", name) };
  const stamp = createHash("sha256");
  for (const [file, data] of [...pictures].sort(([a], [b]) => (a < b ? -1 : 1))) stamp.update(file).update(data);
  stamp.update(JSON.stringify([document.light ?? null, document]));
  return {
    theme: {
      gallery: "icon-theme", version: 1, id: null, label: name, extension, theme: String(contribution.id ?? ""), source,
      imported: new Date().toISOString(), stamp: stamp.digest("hex").slice(0, 16), icons,
      associations: { dark: associationsOf(document) ?? {}, light: associationsOf(document.light), highContrast: associationsOf(document.highContrast) },
      uncovered,
    },
    pictures,
  };
}

// What an import keeps in the themes' folder while it runs (a theme's folder being written, a .vsix the workbench sent) is named by
// its process, so that a later one knows what was left by a program that ended half way (sweepLeft). A dot name: no theme's folder.
const working = new Set();
const workingName = (kind, extension = "") => {
  const name = `.${kind}-${process.pid}-${randomBytes(4).toString("hex")}${extension}`;
  working.add(name);
  return name;
};

// What imports that ended half way left in `directory` taken away: one whose process runs no more (or is this one, which knows its
// own), and one from before 0.5.5, named by no process, once it is an hour old.
async function sweepLeft(directory) {
  for (const name of await fs.readdir(directory).catch(() => [])) {
    const [, pid] = /^\.(?:import|upload)-(?:(\d+)-)?[0-9a-f]{8}(?:\.vsix)?$/.exec(name) ?? [null, null];
    if (pid === null || working.has(name)) continue;
    const file = path.join(directory, name);
    const left = pid === undefined ? await fs.stat(file).then((stat) => Date.now() - stat.mtimeMs > 60 * 60 * 1000, () => false) : Number(pid) === process.pid || !processRuns(Number(pid));
    if (left) await fs.rm(file, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

// `pictures` (Map(<path in the theme's folder> → bytes)) written into `stage`, WRITES_AT_ONCE at a time. It ends once none is being
// written any more, whether it failed or not: the folder may be taken away then.
async function writePictures(stage, pictures, signal) {
  await fs.mkdir(stage, { recursive: true });
  for (const folder of new Set([...pictures.keys()].map((file) => path.posix.dirname(file)))) await fs.mkdir(path.join(stage, ...folder.split("/")), { recursive: true });
  const left = [...pictures].values();
  let failed = null;
  await Promise.all(Array.from({ length: WRITES_AT_ONCE }, async () => {
    for (const [file, data] of left) {
      if (failed) return;
      try {
        signal?.throwIfAborted();
        await fs.writeFile(path.join(stage, ...file.split("/")), data);
      } catch (error) {
        failed ??= { error };
      }
    }
  }));
  if (failed) throw failed.error;
}

// Theme `theme`'s folder made whole beside the others, then renamed into place as `id`'s, so that a theme's folder is whole or not
// there. One there already is taken away after it ("updated"); with `keep` it stays, whoever put it there and when ("there").
async function writeTheme(directory, id, theme, pictures, { keep = false, signal = null, places }) {
  await fs.mkdir(directory, { recursive: true });
  const name = workingName("import");
  const stage = path.join(directory, name);
  const target = path.join(directory, id);
  const there = () => fs.stat(target).then(() => true, () => false);
  try {
    await writePictures(stage, pictures, signal);
    await fs.writeFile(path.join(stage, THEME_FILE), `${JSON.stringify({ ...theme, id }, null, 2)}\n`);
    const moved = [];
    // A folder renamed on Windows may be refused a moment (an icon being read, an indexer), and one put there since the look (another
    // server's start, another import) refuses it everywhere: looked at and tried again briefly.
    for (let tries = 0; ; tries++) {
      if (keep && readThemeRecord(id, places)) return "there";
      if (!moved.length) signal?.throwIfAborted();
      try {
        if (await there()) {
          if (keep && readThemeRecord(id, places)) return "there"; // (another's, renamed into place since the look above)
          const old = path.join(directory, `.old-${randomBytes(4).toString("hex")}`);
          await fs.rename(target, old);
          moved.push(old);
        }
        await fs.rename(stage, target);
        break;
      } catch (error) {
        if (tries >= 20 || !["EPERM", "EACCES", "EBUSY", "ENOTEMPTY", "EEXIST"].includes(error.code)) {
          if (moved.length && !(await there())) await fs.rename(moved.at(-1), target).catch(() => {}); // the one that was there, back
          throw error;
        }
        await sleep(50);
      }
    }
    for (const old of moved) await fs.rm(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    return moved.length ? "updated" : "installed";
  } finally {
    await fs.rm(stage, { recursive: true, force: true }).catch(() => {});
    working.delete(name);
  }
}

/**
 * Import the file icon themes of the package at `source` (a .vsix or a .zip, an extension's folder) or of `bytes` (a .vsix's, the
 * workbench's 选择 .vsix 文件…, `name` its file's name). Resolves to { themes: [{ id, label, did ("installed" | "updated"), icons,
 * uncovered }], skipped: [said()] } (each theme the package holds and was not imported, and why); throws a refusal (said(), `code`)
 * where nothing could be imported. `use`: the first theme imported used at once (the setting, shared/icon-themes.mjs). `keep`: a
 * theme there already by the time its folder is whole stays as it is (`did` "there"). `signal`: ends it, nothing left behind.
 */
export async function importIconTheme({ source = null, bytes = null, name = null, use = false, keep = false, signal = null } = {}, places = globalPlaces()) {
  const directory = iconThemesDirectory(places);
  let pack;
  let temporary = null;
  try {
    if (bytes) {
      if (bytes.length > MAX_PACKAGE) throw refusal(said("文件太大了（超过 {0} MB）", MAX_PACKAGE / 1024 / 1024), { code: "size" });
      await fs.mkdir(directory, { recursive: true });
      temporary = path.join(directory, workingName("upload", ".vsix"));
      await fs.writeFile(temporary, bytes);
      pack = await zipPackage(temporary);
    } else {
      const file = path.resolve(String(source ?? ""));
      const stat = await fs.stat(file).catch(() => null);
      if (!stat) throw refusal(said("找不到这个文件：{0}", file), { code: "missing" });
      if (stat.isDirectory()) pack = folderPackage(file);
      else {
        if (stat.size > MAX_PACKAGE) throw refusal(said("文件太大了（超过 {0} MB）", MAX_PACKAGE / 1024 / 1024), { code: "size" });
        pack = await zipPackage(file).catch((error) => {
          if (error.code) throw error;
          throw refusal(said("这不是 .vsix 或 .zip 文件：{0}", error.message), { code: "package" });
        });
      }
      name ??= path.basename(file);
    }
    const manifestBytes = await pack.read("package.json", MAX_JSON);
    let manifest;
    try {
      manifest = readJsonc(manifestBytes.toString("utf8"));
    } catch (error) {
      throw refusal(said("package.json 读不出来：{0}", error.message), { code: "package" });
    }
    const contributions = Array.isArray(manifest?.contributes?.iconThemes) ? manifest.contributes.iconThemes.filter(isTable) : [];
    if (contributions.length === 0) throw refusal(said("这个扩展没有文件图标主题（package.json 里没有 contributes.iconThemes）"), { code: "none" });
    let nls = null;
    const nlsBytes = await pack.read("package.nls.json", MAX_JSON).catch(() => null);
    if (nlsBytes) try { nls = readJsonc(nlsBytes.toString("utf8")); } catch {}
    const publisher = typeof manifest.publisher === "string" ? manifest.publisher : "";
    const extensionName = typeof manifest.name === "string" ? manifest.name : "";
    const extension = {
      id: [publisher, extensionName].filter(Boolean).join("."), name: extensionName, displayName: localized(manifest.displayName, nls) ?? extensionName,
      publisher, version: typeof manifest.version === "string" ? manifest.version : null,
    };
    const script = Boolean(manifest.main || manifest.browser);
    const themes = [];
    const skipped = [];
    for (const contribution of contributions) {
      const read = await readTheme(pack, contribution, { extension, nls, script, source: name, signal });
      if (read.skipped) {
        skipped.push(read.skipped);
        continue;
      }
      // Its id: the extension's word for the theme; one of another extension's there already, <publisher>.<id>; never Gallery 原生's.
      let id = idOf(contribution.id) || idOf(extension.id) || "theme";
      const other = readThemeRecord(id, places);
      if (id === NATIVE_THEME || (other && other.extension?.id !== extension.id)) id = idOf(`${publisher || "vscode"}.${id}`);
      if (!THEME_ID.test(id)) id = `theme-${randomBytes(3).toString("hex")}`;
      // Imported again: where it was in the list (the first imported first), its first import's time kept.
      const before = readThemeRecord(id, places);
      if (before?.imported) read.theme.imported = before.imported;
      const did = await writeTheme(directory, id, read.theme, read.pictures, { keep, signal, places });
      themes.push({ id, label: read.theme.label, did, icons: Object.keys(read.theme.icons).length, uncovered: read.theme.uncovered });
    }
    if (themes.length === 0) throw Object.assign(refusal(skipped[0] ?? said("没有导入任何主题")), { code: "none", skipped });
    if (use) await chooseIconTheme(themes[0].id, places);
    return { themes, skipped };
  } finally {
    await pack?.close?.();
    if (temporary) {
      await fs.rm(temporary, { force: true }).catch(() => {});
      working.delete(path.basename(temporary));
    }
  }
}

/**
 * The file icon themes Gallery ships (shippedIconThemesDirectory: src/shared/shipped-icon-themes/, the package's assets/icon-themes/),
 * a zip each of a VS Code extension's resources alone (its code left out): `file` the zip, `extension` the extension's id and `theme`
 * the id the extension gives the theme, which is how one imported already is known (its record's extension.id and theme).
 */
export const SHIPPED_ICON_THEMES = Object.freeze([
  Object.freeze({ file: "material-icon-theme-5.41.0.zip", extension: "PKief.material-icon-theme", theme: "material-icon-theme" }),
]);

// Whether `record` (an imported theme's theme.json) is the theme `shipped` names, whatever its version and its id here.
const isShipped = (record, shipped) => String(record?.extension?.id ?? "").toLowerCase() === shipped.extension.toLowerCase() && record?.theme === shipped.theme;

// The shipped themes' import under way in this process, by the folder it puts them in: createIconThemes' list says it (`arriving`).
const arriving = new Map();

/**
 * Gallery's own file icon themes (SHIPPED_ICON_THEMES) put into the asset folder's icon-themes/ once each as a server starts
 * (bringShippedIconThemes, below): one never put there is imported as an import of its zip is (importIconTheme: the theme in use
 * left as it was, Gallery 原生 for a new user), unless a theme of the same extension and id is there already (the user's own import,
 * whatever its version: kept, not imported again), or is by the time this one is whole (`keep`: two servers of one asset folder
 * starting at once, the user's own import meanwhile). Each one imported or found there is recorded in the folder's SHIPPED_FILE
 * ({ gallery: "shipped-icon-themes", version: 1, themes: { <theme>: { extension, version, id, did: "imported" | "there", at } } }),
 * and a theme recorded there is never imported again: one the user removed stays away.
 * NO_PACKS (the tests', shared/block-packs.mjs) imports none; a record there that does not read is left as it is, and nothing is
 * imported. Never rejects: { did: "off" | "unread" | "done", themes: [{ theme, did: "imported" | "there" | "recorded", id } |
 * { theme, failed }] } (one that failed is tried again at the next start); `log` is told what was done, a line each. `wait`: how
 * many milliseconds an import holds off first (nothing waits where there is none to do). `signal` ends it (a server that closes): what
 * it was writing is taken away, the next start imports it.
 */
export async function installShippedIconThemes({ places = globalPlaces(), ...options } = {}) {
  const folder = iconThemesDirectory(places);
  const run = installOnce({ places, ...options });
  arriving.set(folder, run);
  try {
    return await run;
  } finally {
    if (arriving.get(folder) === run) arriving.delete(folder);
  }
}
async function installOnce({ directory = shippedIconThemesDirectory, places, env = process.env, log = () => {}, shipped = SHIPPED_ICON_THEMES, wait = 0, signal = null }) {
  if (packsSkipped(env)) return { did: "off", themes: [] };
  const folder = iconThemesDirectory(places);
  const file = path.join(folder, SHIPPED_FILE);
  const text = await fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? null : error));
  let record = { gallery: "shipped-icon-themes", version: 1, themes: {} };
  if (text !== null) {
    let value = null;
    try {
      value = typeof text === "string" ? JSON.parse(text.replace(/^\uFEFF/, "")) : null;
    } catch {}
    if (!isTable(value) || !isTable(value.themes)) {
      log(`Gallery's file icon themes: ${file} does not read (${text instanceof Error ? text.message : "not its record"}), left as it is: none imported`);
      return { did: "unread", themes: [] };
    }
    record = value;
  }
  const themes = [];
  let changed = false;
  for (const one of shipped) {
    const was = record.themes[one.theme];
    if (isTable(was)) {
      themes.push({ theme: one.theme, did: "recorded", id: typeof was.id === "string" ? was.id : null });
      continue;
    }
    try {
      const found = () => listThemeRecords(places).find((each) => isShipped(each, one));
      if (wait && !found()) await sleep(wait, null, signal ? { signal } : {});
      let made = found();
      let did = "there";
      if (!made) {
        const imported = await importIconTheme({ source: path.join(directory, one.file), keep: true, signal }, places);
        made = imported.themes.map((each) => readThemeRecord(each.id, places)).find((each) => isShipped(each, one));
        if (!made) throw new Error(`${one.file} holds no theme ${one.theme} of ${one.extension}`);
        if (imported.themes.some((each) => each.id === made.id && each.did !== "there")) did = "imported";
        if (did === "imported") log(`Gallery's file icon theme ${made.label} ${made.extension?.version ?? ""} imported into ${folder} (${made.id}), once: 设置 › 组件列表 › 文件图标 turns it on`);
      }
      record.themes[one.theme] = { extension: one.extension, version: made.extension?.version ?? null, id: made.id, did, at: new Date().toISOString() };
      changed = true;
      themes.push({ theme: one.theme, did, id: made.id });
    } catch (error) {
      if (!signal?.aborted) log(`Gallery's file icon theme ${one.theme} could not be imported into ${folder}: ${error?.message ?? error}`);
      themes.push({ theme: one.theme, failed: error?.message ?? String(error) });
    }
  }
  if (changed) {
    try {
      await fs.mkdir(folder, { recursive: true });
      await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
    } catch (error) {
      // Not recorded: the next start finds the theme there and records it then (never a second import).
      log(`Gallery's file icon themes: ${file} could not be written: ${error?.message ?? error}`);
    }
  }
  return { did: "done", themes };
}

// How long after a server listens its import begins: the workbench and the document the user opened are being loaded then, and an
// import at once (a second of work, more than a thousand files) made the first document ever half a second later.
const AFTER_LISTENING = 2000;

/**
 * A server's start of installShippedIconThemes, once it listens and with nothing waiting for it (production.mjs, index.mjs: awaited
 * before the server listened, it was a second of the first start ever, for a theme nobody has turned on yet). `arrived(folder)` is
 * told of a theme put there, its folder: the open workbench reads its settings' list and the sidebar's theme again by it (the asset
 * folder's watch says so too, but on Linux). Then what programs that ended half way through an import left there is taken away
 * (sweepLeft). Returns { done (what it resolves to), stop() (ended, resolved once it has) }.
 */
export function bringShippedIconThemes({ places = globalPlaces(), log, arrived = () => {}, wait = AFTER_LISTENING } = {}) {
  const ending = new AbortController();
  const done = (async () => {
    const answer = await installShippedIconThemes({ places, log, wait, signal: ending.signal });
    if (ending.signal.aborted) return answer;
    for (const theme of answer.themes) if (theme.did === "imported") arrived(path.join(iconThemesDirectory(places), theme.id));
    await sweepLeft(iconThemesDirectory(places));
    return answer;
  })();
  return { done, stop: () => { ending.abort(); return done; } };
}

/**
 * The workbench service's hook (src/workbench/service.mjs `iconThemes`; it imports no server module): list() (iconThemeList; while
 * the theme Gallery ships is being put there, `arriving`, and it is not said to be missing where it is the one the settings name),
 * current() ({ id, stamp }: what the sidebar's outline carries), page(id) (pageTheme), use(id), remove(id), install({ path } |
 * { zip, name }) (importIconTheme; each change answering the list as it is after).
 */
export function createIconThemes(places = () => globalPlaces()) {
  return {
    list() {
      const listed = iconThemeList(places());
      if (!arriving.has(iconThemesDirectory(places()))) return listed;
      if (SHIPPED_ICON_THEMES.some((one) => one.theme === listed.missing)) delete listed.missing;
      return { ...listed, arriving: true };
    },
    current: () => currentIconTheme(places()),
    page: (id) => pageTheme(id, places()),
    async use(id) {
      await chooseIconTheme(id, places());
      return iconThemeList(places());
    },
    async remove(id) {
      const there = await removeIconTheme(id, places());
      if (!there) throw refusal(said("没有这套文件图标：{0}", String(id)), { code: "missing" });
      return iconThemeList(places());
    },
    async install({ path: source, zip, name, use = false } = {}) {
      if (typeof zip === "string") {
        const bytes = Buffer.from(zip, "base64");
        return { imported: await importIconTheme({ bytes, name: typeof name === "string" ? path.basename(name) : null, use: use === true }, places()), ...iconThemeList(places()) };
      }
      if (typeof source !== "string" || !source.trim()) throw refusal(said("请填 .vsix 文件或扩展文件夹的路径"), { code: "body" });
      return { imported: await importIconTheme({ source: source.trim(), use: use === true }, places()), ...iconThemeList(places()) };
    },
  };
}

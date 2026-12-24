import { readdirSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../shared/files.mjs";
import { addFolder, canonicalRoot, folderId, folderKey, folderRefusal, readFolders } from "../shared/folders.mjs";
import { globalPlaces } from "../shared/gallery-paths.mjs";
import { SETTINGS_MARK, defaultFolderPath, oldWorkspaceAt } from "../shared/places.mjs";
import { fileLanguage, fileWords } from "../shared/file-language.mjs";
import { legacyCandidate } from "../core/documents/legacy.mjs";
import { legacySourceInSync } from "./legacy-source.mjs";
import { galleryStarter } from "./gallery-starter.mjs";

// The default folder (默认文件夹; 我的文档 in the sidebar): stage 3c.
// The final layout has no default workspace: the default folder is one
// registration among the others, made at Gallery's first start and never again.
//
//   ensureDefaultFolder()   a server's first start (src/server/production.mjs, index.mjs prepareHost; a gallery command's): when
//                           the data folder's settings.json (globalPlaces().settings) holds no `defaultFolder` mark yet, the default
//                           folder (shared/places.mjs defaultFolderPath: ~/Documents/Gallery, GALLERY_DEFAULT_WORKSPACE's) is
//                             - not there, empty, or a plain folder (no old layout): made when it is not there, given a Gallery
//                               document of one .html to start with (STARTER, in the file language: shared/file-language.mjs;
//                               never over a file of that name) and registered (shared/folders.mjs addFolder), the mark written;
//                             - an old layout (oldLayoutOf: its gallery.json Gallery's, or old documents in it, <slug>/doc.html and
//                               doc.json, report.html and report.json): left as it is, nothing registered, no mark (stage 4a's
//                               migration turns it into a plain folder and registers it; the sidebar and 添加文件夹… say so, low);
//                             - registered already (by any path naming it): the mark alone;
//                             - among the folders the reader took off the sidebar (the registry's `forgotten`), or refused as any
//                               folder is (folderRefusal: in a registered one, the home, the data folder…), or a file: the mark alone,
//                               nothing made (a folder made for it a moment ago taken away again).
//                           Once the mark is there nothing is made or registered again, whatever the reader did with the folder:
//                           removed from the sidebar (从侧边栏移除), deleted, it stays so. The mark: { root, at, how: "made" |
//                           "registered" | "existing" | "removed" | "refused", reason? }.
//   defaultFolderFacts()    what the sidebar says of it (GET outline's folders.unified.defaultFolder): { root, id (its project id, the
//                           registered folder at its path, or null), old? (oldLayoutOf: an old layout not registered, while no mark says
//                           what became of it) }.

/** The key of the mark in the data folder's settings.json. */
export const DEFAULT_FOLDER_MARK = "defaultFolder";
/** The Gallery document the default folder starts with: its file's name and its title, in each language. */
export const STARTER = Object.freeze({
  zh: { name: "开始使用 Gallery.html", title: "开始使用 Gallery" },
  en: { name: "Getting started with Gallery.html", title: "Getting started with Gallery" },
});
/** The most of a default folder's own folders oldLayoutOf looks into for an old document's pair of files. */
export const OLD_LOOKS = 200;

// The starter's blocks, put in the place of the empty paragraph of Gallery's starter (gallery-starter.mjs galleryStarter).
const STARTER_BLOCKS = {
  zh: `<p>这里是「我的文档」：电脑上的一个普通文件夹。Gallery 直接读写里面的文件，不另外存一份；每次修改都留历史版本，可以恢复。</p>

    <h2>怎么开始</h2>
    <ul>
      <li>点侧栏「我的文档」右边的 ＋ 新建一篇，或者直接在这一页上改。</li>
      <li>输入 / 打开块的菜单：标题、列表、待办、表格、图表……</li>
      <li>改动自动保存，不用手动存。</li>
    </ul>

    <h2>让 Agent 来写</h2>
    <p>跟 Claude Code、Codex 这样的 Agent 说「用 Gallery 写一篇……」，它会把文档写成这个文件夹里的一个 .html，写完在侧栏里就能看到、接着改。</p>

    <h2>别的文件夹</h2>
    <p>侧栏右上角的新建按钮和文件夹那一栏的 ··· 菜单里都有「添加文件夹…」：项目里的 Markdown、网页、PDF、图片、表格、代码都能在 Gallery 里打开。不需要「我的文档」时，也可以从侧边栏移除它，里面的文件不动。</p>`,
  en: `<p>This is My documents: an ordinary folder on this computer. Gallery reads and writes its files where they are, keeping no copy of its own; every change keeps a version you can go back to.</p>

    <h2>Getting started</h2>
    <ul>
      <li>Click ＋ beside My documents in the sidebar to make a new document, or change this page right here.</li>
      <li>Type / for the block menu: headings, lists, to-dos, tables, charts…</li>
      <li>Changes are saved as you go.</li>
    </ul>

    <h2>Let an Agent write</h2>
    <p>Ask an Agent such as Claude Code or Codex to "write … with Gallery": it writes the document as an .html in this folder, which then shows in the sidebar for you to read and change.</p>

    <h2>Other folders</h2>
    <p>The New button at the top right of the sidebar and a folder column's ··· menu both have Add folder…: Markdown, web pages, PDFs, pictures, spreadsheets and code of a project all open in Gallery. If you do not need My documents, take it off the sidebar: its files stay where they are.</p>`,
};

/** The text of the default folder's first document (STARTER), in `language` (the file language by default). */
export async function starterDocument(language = fileLanguage()) {
  const { title } = fileWords(STARTER, language);
  const html = await galleryStarter({ title, lang: language === "zh" ? "zh-CN" : "en", language });
  return html.replace(/<p><\/p>/, fileWords(STARTER_BLOCKS, language));
}

/**
 * Whether folder `folder` is of the old layout, by names (no doc.json read, and of a folder holding a pair its .html's first
 * 64 KB, read on where they say nothing yet): { workspace: its gallery.json Gallery's (shared/places.mjs oldWorkspaceAt), documents: how many of its own
 * folders are old documents (doc.html and doc.json, or report.html and report.json, the .html one: the one rule,
 * src/core/documents/legacy.mjs legacySource, MF-16d: a plain page with a data file of its name is none; at most OLD_LOOKS
 * folders looked into) }, or null for neither (and for one not there).
 */
export function oldLayoutOf(folder) {
  let entries = null;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return null;
  }
  const workspace = entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === "gallery.json") && oldWorkspaceAt(folder);
  let documents = 0;
  for (const entry of entries.filter((each) => each.isDirectory() && !each.name.startsWith(".")).slice(0, OLD_LOOKS)) {
    let names = [];
    try {
      names = readdirSync(path.join(folder, entry.name));
    } catch {}
    // An old workspace's own folders by their names, as before (nothing read: what it counts is its pairs); any other folder's by
    // the one rule, its pair's .html read.
    if (workspace ? legacyCandidate(names) : legacySourceInSync(path.join(folder, entry.name), names)) documents++;
  }
  return workspace || documents ? { workspace, documents } : null;
}

// The data folder's settings.json as an object ({} for none), or null where it is there and reads as no JSON object (nothing is
// written over a file another part of Gallery could not read either).
function settingsOf(text) {
  if (text === null) return {};
  try {
    const value = JSON.parse(text.replace(/^﻿/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** The mark (`defaultFolder` of the data folder's settings.json), or null for none (and for a file that does not read). */
export function defaultFolderMark({ file = globalPlaces().settings } = {}) {
  let text = null;
  try {
    text = readFileSync(file, "utf8");
  } catch {}
  const mark = settingsOf(text)?.[DEFAULT_FOLDER_MARK];
  return mark && typeof mark === "object" && !Array.isArray(mark) ? mark : null;
}

// The mark written into settings.json, the rest of it as it was (read, changed and written whole, made again when another wrote it
// meanwhile: as shared/pages.mjs markHomeMade writes its own member). Resolves to whether it is there.
async function writeMark(file, mark) {
  for (let tries = 0; tries < 5; tries++) {
    const text = await fs.readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    const value = settingsOf(text);
    if (!value) return false;
    if (value[DEFAULT_FOLDER_MARK]) return true;
    const next = { ...(text === null ? SETTINGS_MARK : {}), ...value, [DEFAULT_FOLDER_MARK]: mark };
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (await writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`, { expect: text })) return true;
  }
  return false;
}

/**
 * The default folder at a first start (above). Resolves to { did, root, id?, reason?, old? }: `did` "off"
 * (a sandbox's: GALLERY_SANDBOX), "kept" (the mark there: nothing done), "old" (an old layout: nothing done, no mark), "unread"
 * (settings.json there and no JSON object: nothing done), "made" / "registered" (registered now, `id` its project id), "existing"
 * (registered before), "removed" (taken off the sidebar before), "refused" (`reason` folderRefusal's, or "file").
 * `env`, `now`, `language`, `settings`: the tests'.
 */
export async function ensureDefaultFolder({ env = process.env, now = Date.now(), language = fileLanguage(env), settings = globalPlaces({ env }).settings, log = () => {} } = {}) {
  if (env.GALLERY_SANDBOX) return { did: "off" };
  const root = defaultFolderPath({ env });
  let text = null;
  try {
    text = await fs.readFile(settings, "utf8");
  } catch {}
  const stored = settingsOf(text);
  if (!stored) {
    log(`the default folder not looked at: ${settings} reads as no JSON object`);
    return { did: "unread", root };
  }
  if (stored[DEFAULT_FOLDER_MARK]) return { did: "kept", root };
  const at = new Date(now).toISOString();
  const refusedBy = ({ reason, other }) => ({ reason, ...(other ? { other } : {}) });
  const marked = async (how, more = {}) => {
    await writeMark(settings, { root, at, how, ...more });
    return { did: how, root, ...more };
  };
  const registry = readFolders();
  const key = folderKey(canonicalRoot(root) ?? root);
  const registered = folderId(root, { registry });
  if (registered) return marked("existing", { id: registered });
  if (registry.forgotten.some((entry) => folderKey(entry.root) === key || folderKey(canonicalRoot(entry.root) ?? entry.root) === key)) return marked("removed");
  const old = oldLayoutOf(root);
  if (old) {
    log(`the default folder ${root} is of the old layout (${old.workspace ? "a workspace" : `${old.documents} old documents`}): left to gallery migrate`);
    return { did: "old", root, old };
  }
  let made = false;
  try {
    const stat = await fs.stat(root).catch(() => null);
    if (stat && !stat.isDirectory()) return marked("refused", { reason: "file" });
    if (!stat) {
      await fs.mkdir(root, { recursive: true });
      made = true;
    }
  } catch (error) {
    log(`the default folder ${root} not made: ${error.message}`);
    return { did: "refused", root, reason: "unwritable" };
  }
  const empty = made || (await fs.readdir(root).then((names) => names.length === 0, () => false));
  const refusal = await folderRefusal(root, { registry });
  if (refusal && refusal.reason !== "added") {
    if (made) await fs.rmdir(root).catch(() => {});
    return marked("refused", refusedBy(refusal));
  }
  const starter = path.join(root, fileWords(STARTER, language).name);
  try {
    await fs.writeFile(starter, await starterDocument(language), { flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") log(`the default folder's first document not written: ${error.message}`);
  }
  let added;
  try {
    added = await addFolder(root, { now });
  } catch (error) {
    if (!error.refusal) throw error;
    return marked("refused", refusedBy(error.refusal));
  }
  log(`the default folder ${root} registered (${added.id})`);
  return marked(added.added ? (empty ? "made" : "registered") : "existing", { id: added.id });
}

/**
 * What the sidebar says of the default folder (GET outline): { root, id: the project id of the registered folder at
 * its path or null, old?: oldLayoutOf's while it is registered nowhere and no mark says what became of it }.
 */
export function defaultFolderFacts({ registry = readFolders(), env = process.env, settings = globalPlaces({ env }).settings } = {}) {
  const root = defaultFolderPath({ env });
  const id = folderId(root, { registry });
  const old = !id && !defaultFolderMark({ file: settings }) ? oldLayoutOf(root) : null;
  return { root, id, ...(old ? { old } : {}) };
}

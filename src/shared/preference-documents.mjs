import fs from 'node:fs/promises';
import path from 'node:path';
import { globalPlaces, internalWorkspace } from './gallery-paths.mjs';
import { refusal, said } from './i18n/index.mjs';
import { globalFolderFor, settingsTextOf, SETTINGS_MARK, DEVICE_NAMES } from './places.mjs';
import { defaultPreferencesFile, preferenceExamplesDirectory } from './writing-preferences.mjs';
import { moveNoReplace, sha256, writeAtomic } from './files.mjs';
import { withOutlineLock } from './outline.mjs';
import { hintOf, writeHints } from './pages.mjs';
import { digestOf, globalSettings, noteMade } from './made-defaults.mjs';

// A new user starts with Gallery's short generic default (src/shared/writing-preferences.md).
// The user's own <home>/preferences.md from before preference files migrates under the legacy name,
// and a writing-preferences page made then without a `preference` field still means that file.
export const DEFAULT_PREFERENCE = 'preferences/通用写作.md';
export const LEGACY_PREFERENCE = 'preferences/项目报告写作.md';
// Where the preference files are, preferences/<name>.md read from it (the asset folder, ~/.gallery/preferences/:
// ./gallery-paths.mjs globalPlaces), and the file their order and switches are kept in (settings.json of the data folder, made by
// its first write).
const preferencesRoot = () => globalPlaces().assets;
/** The folder the preference files are in (`<preferencesRoot>/preferences`): what 写作偏好's page runtime is mounted on. */
export const preferencesFolder = () => path.join(preferencesRoot(), 'preferences');
// Who hears that this module made, renamed or removed preference files (their names in the folder; null: the whole folder
// read again, as after a change of case alone): 写作偏好's page runtime (src/server/preferences-runtime.mjs), so that it sees
// them before its watcher would.
const listeners = new Set();
export function onPreferencesChanged(listener) { listeners.add(listener); return () => listeners.delete(listener); }
const told = async (names) => { for (const listener of [...listeners]) await Promise.resolve().then(() => listener(names)).catch(() => {}); };
const configFile = () => globalPlaces().settings;
const writeConfiguration = async (config) => {
  await globalFolderFor(configFile());
  await writeAtomic(configFile(), JSON.stringify(config, null, 2) + '\n');
};
async function configuration() {
  const text = await fs.readFile(configFile(), 'utf8').catch(error => { if (error.code === 'ENOENT') return JSON.stringify(SETTINGS_MARK); throw error; });
  const { reads, value } = settingsTextOf(text, internalWorkspace());
  if (!reads || !value || typeof value !== 'object' || Array.isArray(value)) throw refusal(said('{0} 读不出来：改好这个文件后再试', configFile()));
  return value;
}
export function preferenceName(name) {
  if (typeof name !== 'string' || !name.trim() || name !== name.trim() || name.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || name.startsWith('.') || DEVICE_NAMES.has(name.split('.')[0].toLowerCase())) throw new Error('偏好名称不能包含路径或特殊字符');
  return name;
}
export async function preferenceFile(id) {
  if (typeof id !== 'string' || !id.startsWith('preferences/') || !id.endsWith('.md') || 'preferences/' + preferenceName(id.slice(12, -3)) + '.md' !== id) throw new Error('写作偏好路径无效');
  const root = preferencesRoot(), file = path.join(root, id);
  for (const candidate of [path.join(root, 'preferences'), file]) {
    const stat = await fs.lstat(candidate);
    if (stat.isSymbolicLink() || (candidate === file && (!stat.isFile() || stat.nlink > 1))) throw new Error('写作偏好不能是链接或特殊文件');
  }
  return file;
}
// Moves a preference file to another name as the same file (its inode kept), never over one there (./files.mjs
// moveNoReplace: a hard link made and the old name dropped, tried again while another program holds it, the new name taken
// away again when it cannot be dropped; a disk of no hard links renames it, the name looked at first); a change of case
// alone (one name on Windows' disks) is renamed.
async function movePreference(from, to, caseOnly) {
  if (caseOnly) return fs.rename(from, to);
  try { await moveNoReplace(from, to); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('已有同名的写作偏好');
    if (['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw new Error('偏好文件正被别的程序打开，没能改名：关掉它以后再试');
    throw error;
  }
}
// Two names of one file in the folder (a rename stopped between its link and its old name dropped: the process ended, or the
// old name held by another program then): one kept, the one the settings' order names first (else the first by name), the
// others dropped; a name that cannot be dropped now left for the next time, and not listed.
async function oneNameEach(directory, names, order) {
  const groups = new Map();
  for (const name of names) {
    const stat = await fs.lstat(path.join(directory, name), { bigint: true }).catch(() => null);
    if (!stat || !stat.isFile() || stat.nlink < 2n || !stat.ino) continue;
    const key = `${stat.dev}:${stat.ino}`;
    groups.set(key, [...(groups.get(key) ?? []), { name, nlink: stat.nlink }]);
  }
  const hidden = new Set(), kept = new Set(), dropped = [];
  for (const group of groups.values()) {
    // Every name of it here (none elsewhere: a link out of the folder is never listed)
    if (group.length < 2 || BigInt(group.length) !== group[0].nlink) continue;
    const rank = ({ name }) => { const at = order.indexOf('preferences/' + name); return at < 0 ? Infinity : at; };
    const [keep, ...rest] = [...group].sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    kept.add(keep.name);
    for (const { name } of rest) {
      hidden.add(name);
      if (await fs.unlink(path.join(directory, name)).then(() => true, () => false)) dropped.push(name);
    }
  }
  if (dropped.length) await told(dropped);
  return { hidden, kept };
}
export const titledPreference =(text, name) => /^\uFEFF?\s*#\s+[^\r\n]*(?:\r?\n|$)/.test(text) ? text.replace(/^\uFEFF?\s*#\s+[^\r\n]*(?:\r?\n|$)/, () => '# ' + name + '\n') : '# ' + name + '\n\n' + text;
export const listPreferenceDocuments = ({ preview = false } = {}) => withOutlineLock(() => readPreferenceDocuments(preview));
/** Resolves once no change of the preference files is being made (the writers' lock taken and let go): what 写作偏好's page
 * runtime waits for when a page's file is between two names (a rename: linked, its old name dropped, the runtime told). */
export const preferencesSettled = () => withOutlineLock(async () => {});

// The dialog's first-open note (what 写作偏好 is for, and the examples it offers): shown until it is closed,
// by its × or by adding an example, once for the user, whichever browser shows the dialog next:
// hints.json of the data folder's `writingPreferences` (when it was closed, an ISO time), its other keys kept.
const HINT = 'writingPreferences';
/** Whether 写作偏好's first-open note shows: not closed yet. */
export const preferencesHintShown = () => typeof hintOf(internalWorkspace(), HINT) !== 'string';
const closePreferencesHint = () => writeHints(internalWorkspace(), { [HINT]: new Date().toISOString() });
// The examples the note offers, in the package (src/shared/preference-examples/, the release's
// assets/preference-examples/): a project report's writing conventions in Chinese and in English, each
// named by its own heading.
const EXAMPLES = { zh: 'project-report.zh.md', en: 'project-report.en.md' };
async function preferenceExample(language) {
  if (!Object.hasOwn(EXAMPLES, language)) throw new Error('没有这个写作偏好示例');
  const text = await fs.readFile(path.join(preferenceExamplesDirectory, EXAMPLES[language]), 'utf8');
  const heading = /^\s*#\s+([^\r\n]*)/.exec(text)?.[1].trim();
  return { name: preferenceName(heading), text };
}
async function initialize(config) {
  if (config.preferences?.initialized) return false;
  const root = preferencesRoot(), legacy = path.join(root, 'preferences.md');
  const stat = await fs.lstat(legacy).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1)) throw new Error('写作偏好不能是链接或特殊文件');
  const directory = path.join(root, 'preferences');
  await fs.mkdir(directory, { recursive: true });
  if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error('偏好文件夹不能是链接');
  // Whatever pointed at the old preferences.md (its order, off) now points at the file made here.
  const made = stat ? LEGACY_PREFERENCE : DEFAULT_PREFERENCE;
  const text = titledPreference(await fs.readFile(stat ? legacy : defaultPreferencesFile, 'utf8'), path.basename(made, '.md'));
  const file = path.join(root, made);
  try { await fs.writeFile(file, text, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // A previous migration may have stopped after writing the destination. Never overwrite a different document.
    if (stat && await fs.readFile(await preferenceFile(made), 'utf8') !== text) throw new Error('偏好文件已被修改，请重新打开后再试');
  }
  const mapped = values => Array.isArray(values) ? values.map(id => id === 'preferences.md' ? made : id) : [];
  const order = mapped(config.preferences?.order);
  const off = mapped(config.preferences?.off);
  config.preferences = { ...config.preferences, initialized: true, order: order.length ? order : [made], off };
  await writeConfiguration(config);
  // Gallery's own (made from its template, none of the user's before it) where the user's global things are: noted as made
  // (shared/made-defaults.mjs), so that a migration takes an old workspace's 写作偏好 in its place while nobody has changed it.
  if (!stat && globalSettings(configFile())) {
    await noteMade({ preferences: { [made]: digestOf(text) }, settings: { preferences: { ...(order.length ? {} : { order: [made] }), ...(off.length ? {} : { off: [] }) } } });
  }
  if (stat) await fs.unlink(legacy);
  return !stat;
}
// Readers share the writer's lock so a rename cannot temporarily hide a tab and discard its draft.
async function readPreferenceDocuments(preview = false) {
  const config = await configuration();
  const made = await initialize(config);
  const directory = path.join(preferencesRoot(), 'preferences');
  const stat = await fs.lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error('偏好文件夹必须是普通文件夹');
  const entries = stat ? await fs.readdir(directory, { withFileTypes: true }) : [];
  const ids = entries.filter(entry => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.md') && !entry.name.startsWith('.')).map(entry => 'preferences/' + entry.name).sort();
  const order = Array.isArray(config.preferences?.order) ? config.preferences.order : [];
  const off = new Set(Array.isArray(config.preferences?.off) ? config.preferences.off : []);
  const { hidden, kept } = await oneNameEach(directory, ids.map(id => id.slice('preferences/'.length)), order);
  const shown = ids.filter(id => !hidden.has(id.slice('preferences/'.length)));
  // One that cannot be read (gone, a link, another program's lock) left out: the others still listed.
  return Promise.all([...new Set([...order.filter(id => shown.includes(id)), ...shown])].map(async id => {
    let file, text;
    try {
      // The name kept of a file whose other name (in this folder) could not be dropped yet: read as it is.
      file = kept.has(id.slice('preferences/'.length)) ? path.join(directory, id.slice('preferences/'.length)) : await preferenceFile(id);
      text = await fs.readFile(file, 'utf8');
    } catch { return null; }
    const item = { id, file, name: path.basename(id, '.md'), enabled: !off.has(id), revision: sha256(text), made: id === DEFAULT_PREFERENCE && made };
    if (preview) {
      // Skip the document title. Keep the existing list API free of document contents.
      item.preview = text.slice(0, 4096).replace(/^\s*#\s+[^\n]*(?:\n|$)/, '')
        .replace(/^\s*(?:#{1,6}|[-*+>])\s+/gm, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim().slice(0, 320);
    }
    return item;
  })).then(items => items.filter(Boolean));
}

/** All writers hold the outline's lock (the sidebar's, workbench.lock of the data folder); the rest of settings.json survives unchanged. */
export async function changePreferenceDocuments(change) {
  return withOutlineLock(async () => {
    const list = await readPreferenceDocuments();
    const item = list.find(item => item.id === change.id);
    const config = await configuration();
    let order = list.map(item => item.id), off = list.filter(item => !item.enabled).map(item => item.id), selected = change.id;
    const names = [];
    if (change.action === 'closeHint') {
      await closePreferencesHint();
      return { items: list, selected: change.id, hint: false };
    }
    if (change.action === 'order') {
      if (!Array.isArray(change.order) || new Set(change.order).size !== list.length || change.order.length !== list.length || change.order.some(id => !order.includes(id))) throw new Error('偏好列表已变更，请重试');
      order = change.order;
    } else if (change.action === 'create' || change.action === 'duplicate') {
      if (change.action === 'duplicate' && !item) throw new Error('找不到写作偏好');
      const name = preferenceName(change.name), id = 'preferences/' + name + '.md';
      const directory = path.join(preferencesRoot(), 'preferences');
      await fs.mkdir(directory, { recursive: true });
      if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error('偏好文件夹不能是链接');
      const text = change.action === 'duplicate' ? await fs.readFile(await preferenceFile(item.id), 'utf8') : '';
      await fs.writeFile(path.join(preferencesRoot(), id), titledPreference(text, name), { flag: 'wx' });
      const at = item ? order.indexOf(item.id) + 1 : order.length;
      order.splice(at, 0, id); selected = id;
      names.push(path.basename(id));
    } else if (change.action === 'example') {
      // A new preference made of an example, last, enabled, its text the example's as it is (under a name
      // of its own where the example's is taken, the dialog's rule for 新偏好: "<name> 2", "<name> 3"…,
      // the heading made the same); the note closed with it.
      const example = await preferenceExample(change.language);
      const taken = name => list.some(item => item.name.toLowerCase() === name.toLowerCase());
      let name = example.name;
      for (let n = 2; taken(name); n++) name = example.name + ' ' + n;
      const id = 'preferences/' + preferenceName(name) + '.md';
      const directory = path.join(preferencesRoot(), 'preferences');
      await fs.mkdir(directory, { recursive: true });
      if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error('偏好文件夹不能是链接');
      await fs.writeFile(path.join(preferencesRoot(), id), name === example.name ? example.text : titledPreference(example.text, name), { flag: 'wx' });
      order.push(id); selected = id;
      names.push(path.basename(id));
      await closePreferencesHint();
    } else {
      if (!item) throw new Error('找不到写作偏好');
      const file = await preferenceFile(item.id);
      if (change.action === 'enabled') {
        if (typeof change.enabled !== 'boolean') throw new Error('启用状态无效');
        off = off.filter(id => id !== item.id); if (!change.enabled) off.push(item.id);
      } else if (change.action === 'rename' || change.action === 'delete') {
        if (change.revision !== item.revision) throw new Error('偏好文件已被修改，请重新打开后再试');
        if (change.action === 'rename') {
          const name = preferenceName(change.name), id = 'preferences/' + name + '.md';
          if (id === item.id) return { items: list, selected: id };
          // The file moves as itself (the same inode), so 写作偏好's page, open on it by its file id, stays on it: its runtime
          // told at once, its record following that inode to the new name, before the heading's write makes the file anew.
          const target = path.join(preferencesRoot(), id), caseOnly = id.toLowerCase() === item.id.toLowerCase();
          await movePreference(file, target, caseOnly);
          // A change of case alone: the runtime reads the whole folder (null). Told the two names, a disk that tells no case
          // apart (Windows, macOS) still finds the old one (its lstat), so its record stayed there and the new name got another:
          // the page open on the file answered 404 and its edits were refused (the second review of 5a-E).
          await told(caseOnly ? [null] : [path.basename(item.id), path.basename(id)]);
          // Its `# 名字` heading made the new name's: written whole (./files.mjs writeAtomic) and only over the text read; a
          // commit of its page between the read and the write: read again, the heading put on what the commit wrote.
          for (let attempt = 0; attempt < 5; attempt++) {
            const before = await fs.readFile(target, 'utf8'), text = titledPreference(before, name);
            if (text === before || await writeAtomic(target, text, { expect: before })) break;
          }
          order = order.map(value => value === item.id ? id : value); off = off.map(value => value === item.id ? id : value); selected = id;
          names.push(path.basename(id));
        } else {
          await fs.unlink(file);
          order = order.filter(id => id !== item.id); off = off.filter(id => id !== item.id); selected = order[0];
          names.push(path.basename(item.id));
        }
      } else throw new Error('未知的偏好操作');
    }
    config.preferences = { ...config.preferences, order, off };
    await writeConfiguration(config);
    if (names.length) await told(names);
    return { items: await readPreferenceDocuments(), selected, hint: preferencesHintShown() };
  });
}

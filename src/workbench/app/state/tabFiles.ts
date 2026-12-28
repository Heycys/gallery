import { createStore } from '../lib/store';
import * as api from '../workspace/api';
import type { FolderEntryDoc, TabFile } from '../workspace/types';
import { learnFolderDocs, workspaceStore } from '../workspace/store';
import { formatOf } from '../../../shared/format-rows.mjs';
import { fileOfEntry, isFolderEntry } from '../../../shared/project-id.mjs';
import { followTab } from './navigation';
import { tabsStore } from './tabs';

/**
 * 标签跟着文件走（TB7，docs/workbench.md「A tab follows its file」）：开着两个以上标签时（桌面版、浏览器版一样；只有一个标签时这里什么也不做），
 * 一个文档标签开着的条目（~fp-<文件夹 id>/<文件 id>）不在 reports 里了（侧栏重新读那一层时没有它：改名移到了没读过的一层、被别的程序移到另一个文件夹、
 * 进了回收站、文件夹从侧栏移除了、文件夹找不到了），就问服务器它的文件现在怎样（GET resolve，src/server/favorite-files.mjs resolvedEntries：
 * 按文件 id，登记表跟着改名、移动、合并，从不按同名猜）：
 * - 在：它的样子放进 reports（learnFolderDocs，和收藏里的一篇一样），条目换了（另一个文件夹、并进了另一条记录）时标签的键跟着换（navigation.ts followTab，
 *   活动的那个照常换过去）；
 * - 不在：记下它上次在哪、为什么（tabFilesStore），标签变灰（TabBar.tsx），换到它时文档区说明（features/report/TabMissing.tsx）。文件回来了
 *   （撤销删除、从回收站还原、文件夹加回）自己接上：本地文件夹或工作区一变就再问一次还缺着的。
 * 侧栏刚读到同一个文件 id 在另一个文件夹里（Gallery 自己跨文件夹拖过去）时不用问，当场换键。问过的条目在下一次变动之前不再问。
 */

/** 文档标签开着的文件，服务器上次说的样子，按标签的条目（问的那个；换了键的两个都记） */
export const tabFilesStore = createStore<Record<string, TabFile>>({});

const multi = () => tabsStore.get().tabs.length > 1;
/** 窗口的文档标签开着的条目（文件夹里的文档：~fp-<文件夹 id>/<文件 id>，单独打开的文件也是这个样子） */
const entriesOf = () => tabsStore.get().tabs.map(tab => (tab.target.kind === 'document' ? tab.target.slug : null)).filter((slug): slug is string => isFolderEntry(slug));

// 服务器没说格式时按文件名猜（和 state/favorites.ts 的一样：.html 先当 Gallery 文档，都不是的当普通网页）
const formatGuess = (name: string): string => { const row = formatOf(name); return !row ? 'web-html' : row.id === 'web-html' ? 'gallery-html' : row.id; };

/** 本地文件夹、工作区变了的次数：问过的条目在下一次变动之前不再问 */
let round = 0;
const asked = new Map<string, number>();
let queued = new Set<string>();
let loading = false;
let timer = 0;

/** 收下服务器说的：在的放进 reports，换了条目的标签跟着换，每一篇记下 */
function know(files: TabFile[]) {
  const reports = workspaceStore.get().reports;
  const moved: Array<[string, string]> = [];
  const facts: Record<string, TabFile> = {};
  for (const file of files) {
    facts[file.entry] = file;
    if (file.key !== file.entry) { facts[file.key] = file; moved.push([file.entry, file.key]); }
    if (file.missing || !file.folder || !file.path) continue;
    const known = reports[file.key];
    const icon = file.icon ?? known?.icon;
    const doc: FolderEntryDoc = { id: file.file, name: file.name, path: file.path, format: file.format ?? known?.format ?? formatGuess(file.name), ...(icon ? { icon } : {}), ...(file.large ? { large: true } : {}), ...(file.unlisted ? { unlisted: file.unlisted, ...(file.unlistedAt ? { unlistedAt: file.unlistedAt } : {}) } : {}) };
    learnFolderDocs(file.folder, null, [doc]);
  }
  tabFilesStore.set(s => ({ ...s, ...facts }));
  for (const [from, to] of moved) void followTab(from, to);
}

/**
 * 一个条目的文件现在在哪（重新打开关掉的标签：state/reopenTab.ts；它不在 reports 里时）：在的放进 reports、答它现在的条目，不在了 null，
 * 文件夹第一遍还没读完、说不准时 undefined
 */
export async function entryNow(entry: string): Promise<string | null | undefined> {
  const { files, scanning } = await api.resolveEntries([entry]);
  const file = files?.[0];
  if (!file || file.missing) return scanning ? undefined : null;
  know([file]);
  return workspaceStore.get().reports[file.key] ? file.key : null;
}

/** 问一次排着的（一次只问一批；问的时候又排进来的，问完再问） */
async function ask() {
  if (loading) return;
  loading = true;
  try {
    while (queued.size && multi()) {
      const entries = [...queued].filter(entry => entriesOf().includes(entry)).slice(0, 64);
      queued = new Set([...queued].filter(entry => !entries.includes(entry)));
      if (!entries.length) break;
      for (const entry of entries) asked.set(entry, round);
      try {
        const { files, scanning } = await api.resolveEntries(entries);
        // 文件夹第一遍还没读完（C1）时说不在的先不记（标签不变灰）：读完时服务器说 folder <id>，下一轮再问
        if (multi()) know((files ?? []).filter(file => !(scanning && file.missing)));
      } catch { /* 服务器不在（或太旧，没有这条路由）：标签照旧 */ }
    }
  } finally { loading = false; }
}

/**
 * 看一遍窗口的文档标签（标签、reports 变了，本地文件夹变了）：开着的条目不在 reports 里的，侧栏读到了同一个文件在别处的当场换键，别的这一轮没问过的排进去问
 */
function check() {
  if (!multi()) return;
  const { reports, folders } = workspaceStore.get();
  // 不在 reports 里的，和文件夹找不到了的（盘没接上：列表里还留着它）
  const lost = entriesOf().filter(entry => !reports[entry] || folders[reports[entry].workspace ?? '']?.there === false);
  if (!lost.length) return;
  let byFile: Map<string, string> | null = null;
  for (const entry of lost) {
    const file = fileOfEntry(entry);
    byFile ??= new Map(Object.keys(reports).filter(isFolderEntry).map(key => [fileOfEntry(key)!, key]));
    const now = file ? byFile.get(file) : undefined;
    if (now && now !== entry && reports[entry] === undefined) { queueMicrotask(() => void followTab(entry, now)); continue; }
    if (asked.get(entry) === round) continue;
    queued.add(entry);
  }
  if (!queued.size) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => void ask(), 250);
}

/** 本地文件夹、工作区变了（服务器的事件流）：还缺着的、不在 reports 里的再问一次 */
const changed = () => { round += 1; check(); };

let unheard: Array<() => void> = [];
/** 开着两个以上标签时听本地文件夹和工作区的变动，一个时不听；不在的标签的记录拿掉 */
function follow() {
  const on = multi();
  if (on && !unheard.length) unheard = [api.onFolderChange(changed), api.onWorkspaceChange(changed)];
  else if (!on && unheard.length) { unheard.forEach(stop => stop()); unheard = []; }
  const open = new Set(entriesOf());
  const facts = tabFilesStore.get();
  if (Object.keys(facts).some(entry => !open.has(entry))) tabFilesStore.set(Object.fromEntries(Object.entries(facts).filter(([entry]) => open.has(entry))));
  check();
}
tabsStore.subscribe(follow);
workspaceStore.subscribe(check);

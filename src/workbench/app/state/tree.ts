import { createStore } from '../lib/store';
import { storage } from '../lib/util';
import { KEYS } from '../../../shared/renamed-storage.mjs';
import { workspaceStore } from '../workspace/store';
import { isFolderId, isProjectId } from '../../../shared/project-id.mjs';
import { parseExtensionKey } from '../../../shared/extension-sidebar.mjs';

/** 侧栏树的展开状态 + 分组折叠状态（界面状态，只存在本地） */
interface TreeState {
  /** key = 文件夹里的一层（<fp- id>:<路径>）、合集里的一项（coll:…）、扩展的条目（~<扩展 id>/<条目 id>） */
  expanded: Record<string, true>;
  /** key = "fav"（收藏），或一栏的 id；「临时文件」（TEMP）没有这一项时是收着的，存了 false 才展开（sectionCollapsed） */
  collapsedSections: Record<string, boolean>;
  /**
   * 本地文件夹那一栏列什么（A4，docs/folders.md「All files」）：key 是文件夹 id，"all" 是「全部文件」（磁盘上的全部文件夹和文件），"documents" 是「文档」
   * （Gallery 能打开的文档和装着它们的文件夹）；读者自己拨过的才有这一项，没有的按默认（byDefault）。每个文件夹各记各的，存在这台浏览器上，升级不动它
   */
  scopes: Record<string, 'all' | 'documents'>;
  /**
   * 读者没拨过的栏里，默认列「全部文件」的（「文档」一样也列不出来、磁盘上有别的文件：treeModel.ts 读到第一层时定）；别的默认是「文档」。
   * 不存：下次载入侧栏时再看一遍，那时有了文档就是「文档」了
   */
  byDefault: Record<string, true>;
}

const KEY = KEYS.tree;
// 分栏之前「文档」分组记作 reports（旧版的文档树）：用不上了，读的时候丢掉
function stored(): TreeState {
  const state = storage.get<Partial<TreeState>>(KEY) ?? {};
  const { reports: _old, ...rest } = state.collapsedSections ?? {};
  void _old;
  const scopes = Object.fromEntries(Object.entries(state.scopes ?? {}).filter(([id, scope]) => isFolderId(id) && (scope === 'all' || scope === 'documents'))) as TreeState['scopes'];
  return { expanded: state.expanded ?? {}, collapsedSections: rest, scopes, byDefault: {} };
}
export const treeStore = createStore<TreeState>(stored());
treeStore.subscribe(() => {
  const { byDefault: _, ...kept } = treeStore.get();
  storage.set(KEY, kept);
});

/** 收藏（"fav"），或一栏的 id */
export type SectionKey = string;
export const FAV = 'fav';

export function setExpandedKey(key: string, open: boolean) {
  treeStore.set(s => {
    if (!!s.expanded[key] === open) return s;
    const expanded = { ...s.expanded };
    if (open) expanded[key] = true; else delete expanded[key];
    return { ...s, expanded };
  });
}
export const toggleExpandedKey = (key: string) => setExpandedKey(key, !treeStore.get().expanded[key]);

/** 侧栏「临时文件」那一节的键（0.5.2，排查记录 3.3：默认收着，只显示标题） */
export const TEMP = 'temp-files';
/** 一节收着没有：「临时文件」默认收着（存着 false 才是展开的），别的默认展开（存着 true 才是收着的） */
export const sectionCollapsed = (state: Pick<TreeState, 'collapsedSections'>, key: SectionKey) => (key === TEMP ? state.collapsedSections[key] !== false : Boolean(state.collapsedSections[key]));

export function toggleSection(key: SectionKey) {
  treeStore.set(s => ({ ...s, collapsedSections: { ...s.collapsedSections, [key]: !sectionCollapsed(s, key) } }));
}
/** 本地文件夹 id 那一栏是不是「全部文件」（A4）：读者拨过的照他拨的，没拨过的按默认 */
export const allFilesOf = (state: Pick<TreeState, 'scopes' | 'byDefault'>, id: string) => (state.scopes[id] ? state.scopes[id] === 'all' : Boolean(state.byDefault[id]));
/** 是「全部文件」的那几栏 */
export const allFilesFolders = (state: Pick<TreeState, 'scopes' | 'byDefault'>) => [...new Set([...Object.keys(state.scopes), ...Object.keys(state.byDefault)])].filter(id => allFilesOf(state, id));
/** 读者把本地文件夹 id 那一栏换成「全部文件」（all）或「文档」：记下来，以后就照这个 */
export function setAllFiles(id: string, all: boolean) {
  treeStore.set(s => (allFilesOf(s, id) === all ? s : { ...s, scopes: { ...s.scopes, [id]: all ? 'all' : 'documents' } }));
}
/** 没拨过的 id 那一栏这次默认列「全部文件」 */
export const allFilesByDefault = (id: string) => treeStore.set(s => ({ ...s, byDefault: { ...s.byDefault, [id]: true } }));

export function openSection(key: SectionKey) {
  treeStore.set(s => (sectionCollapsed(s, key) ? { ...s, collapsedSections: { ...s.collapsedSections, [key]: false } } : s));
}

/**
 * 这台浏览器记着的展开状态里旧版布局的键（文档的 slug、收藏里的 fav:<slug>、别的项目前缀的条目）用不上了（5a-B）：
 * 读到工作区以后静默丢掉，不说什么。留下文件夹里的（<fp- id>:<路径>）、合集的（coll:…）和扩展条目的（~<扩展 id>/<条目 id>）。
 * 栏的折叠状态（collapsedSections）不动：键是栏的 id，没有这一栏时本来就用不上
 */
function dropOldKeys() {
  const ws = workspaceStore.get();
  if (ws.status !== 'ready') return;
  unfollowOld();
  const { expanded } = treeStore.get();
  const kept = Object.fromEntries(Object.entries(expanded).filter(([key]) => currentKey(key)));
  if (Object.keys(kept).length !== Object.keys(expanded).length) treeStore.set(s => ({ ...s, expanded: kept as Record<string, true> }));
}
function currentKey(key: string) {
  if (key.startsWith('coll:')) return true;
  const colon = key.indexOf(':');
  if (colon > 0 && isFolderId(key.slice(0, colon))) return true;
  const named = parseExtensionKey(key);
  return Boolean(named) && !isProjectId(named!.extension);
}
const unfollowOld = workspaceStore.subscribe(dropOldKeys);

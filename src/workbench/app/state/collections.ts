import { createStore } from '../lib/store';
import * as api from '../workspace/api';
import type { CollectionInfo, CollectionItem, FolderEntryDoc } from '../workspace/types';
import { learnFolderDocs, workspaceStore } from '../workspace/store';
import { formatOf } from '../../../shared/format-rows.mjs';

/**
 * 侧栏的合集（3b，docs/folders.md「Collections」）：服务器读到的全部合集（GET /__gallery/workspace/collections）。on：服务说有合集
 * （没有时侧栏里没有合集、文件夹那一行的菜单里也没有「添加到合集」）。located：刚定位到的那一项（重复添加时短暂高亮，
 * 「合集 id/键」），missing：文档区正在说明的那条缺失的引用（MissingView）
 */
interface CollectionsState {
  on: boolean;
  list: CollectionInfo[];
  located: string | null;
  missing: { collection: string; key: string } | null;
}
export const collectionsStore = createStore<CollectionsState>({ on: false, list: [], located: null, missing: null });

/**
 * 合集展开状态在侧栏树的展开状态里的键（state/tree.ts）：合集（顶层的、子合集）是 coll:<id>，里面一项是 coll:<它所在的合集的 id>/<键>。
 * 子合集的 id 和合集一样全局不重复，所以以前分组的展开状态（coll:<合集>/<g-…>）不再认，只是界面状态
 */
export const collectionKey = (collection: string, key?: string) => (key ? `coll:${collection}/${key}` : `coll:${collection}`);
/** 侧栏里合集区那一组的键（折叠状态记在 state/tree.ts，和栏的一样） */
export const COLLECTIONS_SECTION = 'collections';

/** 一个合集：顶层的（CollectionInfo），或子合集（合集里 kind 为 coll 的一项）当成合集看（items 是它的 children） */
export type CollectionNode = CollectionInfo;
export const nodeOfItem = (item: Extract<CollectionItem, { kind: 'coll' }>): CollectionNode => ({ id: item.id, title: item.title, ...(item.home ? { home: item.home } : {}), count: item.count, items: item.children });

/** 合集里各层的每一项（先父后子，子合集里的也算） */
export function* itemsOf(items: CollectionItem[]): Generator<CollectionItem> {
  for (const item of items) {
    yield item;
    yield* itemsOf(item.children);
  }
}
/** 合集里各层的每一项和它所在的合集的 id（scope：子合集里的项是子合集的 id），先父后子 */
export function* rowsOf(scope: string, items: CollectionItem[]): Generator<{ scope: string; item: CollectionItem }> {
  for (const item of items) {
    yield { scope, item };
    yield* rowsOf(item.kind === 'coll' ? item.id : scope, item.children);
  }
}
/**
 * 合集 id（顶层的或任一层的子合集）：它自己（CollectionNode）、要让它看得见得展开的各行的键（从顶层往下，不含它自己）、它在哪个合集里（顶层的是 null）、
 * 它所在的顶层合集；没有时 null
 */
export function findCollection(id: string, list = collectionsStore.get().list): { node: CollectionNode; keys: string[]; parent: string | null; top: CollectionInfo } | null {
  for (const top of list) {
    if (top.id === id) return { node: top, keys: [], parent: null, top };
    const walk = (scope: string, items: CollectionItem[], keys: string[]): { node: CollectionNode; keys: string[]; parent: string | null; top: CollectionInfo } | null => {
      for (const item of items) {
        if (item.kind === 'coll' && item.id === id) return { node: nodeOfItem(item), keys, parent: scope, top };
        const found = item.kind === 'coll' ? walk(item.id, item.children, [...keys, collectionKey(item.id)]) : walk(scope, item.children, [...keys, collectionKey(scope, item.key)]);
        if (found) return found;
      }
      return null;
    };
    const found = walk(top.id, top.items, [collectionKey(top.id)]);
    if (found) return found;
  }
  return null;
}
/** 合集 collection 自己的一项（不进它里面的子合集）和它上面的各层（从顶层往下，不含它自己）；没有时 null */
export function findCollectionItem(collection: CollectionNode | undefined, key: string): { item: CollectionItem; above: CollectionItem[] } | null {
  if (!collection) return null;
  const walk = (items: CollectionItem[], above: CollectionItem[]): { item: CollectionItem; above: CollectionItem[] } | null => {
    for (const item of items) {
      if (item.key === key) return { item, above };
      if (item.kind === 'coll') continue;
      const found = walk(item.children, [...above, item]);
      if (found) return found;
    }
    return null;
  };
  return walk(collection.items, []);
}
/** 引用了文件 entry（~fp-<文件夹 id>/<文件 id>）的合集 */
export const collectionsHolding = (entry: string, list = collectionsStore.get().list) => list.filter(collection => [...itemsOf(collection.items)].some(item => item.kind === 'doc' && item.entry === entry));

/**
 * 收下服务器给的合集：在的文档放进 reports（和文件夹里读到的文档一样：learnFolderDocs，打开、标题、改名都照它走）；服务器没给图标时用侧栏已经读到的
 */
export function takeCollections(on: boolean, list: CollectionInfo[]) {
  const byFolder = new Map<string, FolderEntryDoc[]>();
  const reports = workspaceStore.get().reports;
  for (const collection of list) {
    for (const item of itemsOf(collection.items)) {
      if (item.kind !== 'doc' || !item.entry || !item.folder || !item.path) continue;
      const known = reports[item.entry];
      const icon = item.icon ?? known?.icon;
      const doc: FolderEntryDoc = { id: item.file, name: item.name, path: item.path, format: item.format ?? known?.format ?? formatGuess(item.name), ...(icon ? { icon } : {}) };
      byFolder.set(item.folder, [...(byFolder.get(item.folder) ?? []), doc]);
    }
  }
  for (const [folder, docs] of byFolder) learnFolderDocs(folder, null, docs);
  collectionsStore.set(s => ({ ...s, on, list }));
}
// 服务器没说格式时按文件名猜：格式登记表的行（shared/format-rows.mjs formatOf），.html 先当 Gallery 文档（打开时才看得出来），都不是的当普通网页（和 favorites.ts 的一样）
const formatGuess = (name: string): string => { const row = formatOf(name); return !row ? 'web-html' : row.id === 'web-html' ? 'gallery-html' : row.id; };

/** 重新读一次（并发的合并成一次，读着的时候又要读就读完再读一次）；读不到时照旧 */
let loading: Promise<void> | null = null;
let again = false;
export function loadCollections(): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try {
      do {
        again = false;
        const { on, collections } = await api.collections();
        takeCollections(on, collections ?? []);
      } while (again);
    } catch { /* 服务器不在：侧栏照旧 */ } finally { loading = null; }
  })();
  return loading;
}

/** 本地文件夹里的文件变了（改名、删除、外部移动）：合集里的引用跟着它的文件，过一会儿重新读一次 */
let timer = 0;
export function collectionsSoon() {
  clearTimeout(timer);
  timer = window.setTimeout(() => void loadCollections(), 250);
}

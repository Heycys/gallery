import { t } from '../../../shared/i18n/index.mjs';
import { toast } from '../components/Toast';
import { leaveReport } from '../session/guard';
import { COLLECTIONS_SECTION, collectionKey, collectionsStore, findCollection, findCollectionItem, loadCollections, takeCollections, type CollectionNode } from '../state/collections';
import { openReport } from '../state/navigation';
import { openSection, setExpandedKey } from '../state/tree';
import * as api from './api';
import { editReportTitle } from './commands';
import { learnFolderDocs, workspaceStore } from './store';
import type { CollectionInfo, CollectionItem } from './types';

/**
 * 合集的操作（3b，docs/folders.md「Collections」；侧栏在 features/sidebar/SidebarCollections.tsx）：每一次都是服务器上的一次修改
 * （POST /__gallery/workspace/collections，src/server/collections.mjs），回答带改完以后的全部合集，侧栏马上换上。合集里只动引用：
 * 移出合集、删除合集（子合集也一样）都不碰文件，所以不确认，底部一句带「撤销」（照用户确认的设计稿：「删除这个合集」不弹确认）；
 * 改名是真的改文件名（renameFolderEntry，和文件夹里那一行一样）。合集里可以再建合集（子合集，2026-12-13 起代替分组），下面说的「合集」
 * 都是顶层的或任一层的子合集，按 id 认（state/collections.ts findCollection）
 */
export type Place = { ref?: string | null; pos?: 'before' | 'after' | 'inside' | 'inside-start' | 'start' | 'end' };

const fail = (error: unknown) => toast((error as Error).message || t('操作失败'), { duration: 6000 });
const collectionOf = (id: string) => findCollection(id)?.node;
/** 合集的名字（空的叫「未命名合集」） */
export const collectionTitle = (collection: CollectionInfo | CollectionNode | undefined) => collection?.title || t('未命名合集');
/** 一项在侧栏上的名字：文档引用是文件名（Gallery 文档不带 .html），子合集是它的名字（空的叫「未命名合集」） */
export const itemName = (item: CollectionItem) => (item.kind === 'coll' ? item.title || t('未命名合集') : item.format === 'gallery-html' ? item.name.replace(/\.html?$/i, '') : item.name);

async function change(op: string, body: Record<string, unknown>) {
  const answer = await api.changeCollection(op, body);
  takeCollections(true, answer.collections);
  return answer;
}

/** 让合集里的一项看得见：合集区、合集（子合集连同它上面的各层）和这一项上面的各层都展开 */
export function revealInCollection(collection: string, key?: string) {
  openSection(COLLECTIONS_SECTION);
  const found = findCollection(collection);
  for (const above of found?.keys ?? []) setExpandedKey(above, true);
  setExpandedKey(collectionKey(collection), true);
  if (!key) return;
  for (const above of findCollectionItem(found?.node, key)?.above ?? []) setExpandedKey(collectionKey(collection, above.key), true);
}

/** 重复添加时定位到已有的那一项：展开、滚到那一行、短暂高亮（用户 #3：重复添加时定位已有条目，主动拖动才改变位置） */
export function locateInCollection(collection: string, key: string) {
  revealInCollection(collection, key);
  const located = `${collection}/${key}`;
  collectionsStore.set(s => ({ ...s, located }));
  requestAnimationFrame(() => document.querySelector(`.row[data-scope="coll"][data-coll="${CSS.escape(collection)}"][data-item="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' }));
  window.setTimeout(() => collectionsStore.set(s => (s.located === located ? { ...s, located: null } : s)), 1600);
}

/**
 * 刚新建、还没起过名字的合集（新建合集、新建子合集、「添加到合集 › 新建合集…」）：名字留空确定、按 Esc、或改名框没确定就收起时，自动取消新建
 * （用户 2026-12-13：新建合集如果没有命名，那就应该自动取消新建）：悄悄删掉它，不提示、不给撤销
 */
const unnamed = new Set<string>();
async function dropUnnamed(id: string) {
  if (!unnamed.delete(id)) return;
  try { await change('delete', { id }); } catch { void loadCollections(); }
}

/** 新建合集（合集区标题的右键菜单「新建合集」，或「添加到合集 › 新建合集…」带着那篇文档）：建好后由侧栏开始改名；第一个合集时说一句合集是什么。返回它的 id */
export async function newCollection(file?: string): Promise<string | null> {
  const first = collectionsStore.get().list.length === 0;
  try {
    const answer = await change('create', { title: '', ...(file ? { file } : {}) });
    if (!answer.id) return null;
    unnamed.add(answer.id);
    revealInCollection(answer.id);
    if (first) toast(t('合集只放引用，文件还在原处'), { detail: t('回车确定名字'), duration: 6000, routine: true });
    return answer.id;
  } catch (error) { fail(error); return null; }
}

/** 新建子合集（合集那一行的菜单「新建子合集」）：放在 parent 的最后，建好后由侧栏在那一行上开始改名。返回它的 id */
export async function newSubCollection(parent: string): Promise<string | null> {
  try {
    const answer = await change('create', { parent, title: '' });
    if (!answer.id) return null;
    unnamed.add(answer.id);
    revealInCollection(answer.id);
    return answer.id;
  } catch (error) { fail(error); return null; }
}

/** 改名框确定（Enter、点到别处）：刚新建、名字留空的取消新建；别的空名字、没改的不动 */
export async function renameCollection(id: string, title: string) {
  const typed = title.trim();
  if (!typed) { void dropUnnamed(id); return; }
  unnamed.delete(id);
  if (typed === collectionOf(id)?.title) return;
  try { await change('rename', { id, title: typed }); } catch (error) { fail(error); }
}
/** 改名框放弃（Esc，或没确定就收起）：刚新建的取消新建 */
export const cancelRename = (id: string) => void dropUnnamed(id);

/** 合集在合集区里的位置（拖动合集那一行）；子合集拖到顶层的两个合集之间：拿出来，成为顶层的合集 */
export async function orderCollection(id: string, index: number) {
  try { await change('order', { id, index }); } catch (error) { fail(error); }
}
/** 顶层的合集放进合集 to（拖到那一行的中间）：成为它的子合集，排在最后 */
export async function nestCollection(id: string, to: string) {
  try {
    await change('nest', { id, to });
    revealInCollection(to);
  } catch (error) { fail(error); }
}

/** 删除这个合集（顶层的、子合集一样；不确认：只删这份组织，文件都不动），底部提示带撤销 */
export async function deleteCollection(id: string) {
  const title = collectionTitle(collectionOf(id));
  unnamed.delete(id);
  try {
    const answer = await change('delete', { id });
    toast(t('已删除合集「{0}」', title), { detail: t('文件都不动'), action: t('撤销'), onAction: () => void (answer.removed ? restoreCollection(answer.removed, answer.index) : restoreCollection(answer.before)) });
  } catch (error) { fail(error); }
}
async function restoreCollection(collection: unknown, index?: number) {
  try { await change('restore', { collection, ...(index !== undefined ? { index } : {}) }); } catch (error) { fail(error); }
}

/**
 * 删除所有合集（合集区标题的右键，有两个以上合集时；用户 2026-12-17）：顶层的合集从后往前一个个删（子合集跟着它们），只删这份组织、文件都不动，
 * 所以和删一个一样不确认，底部一句带撤销；撤销按原来的位置从前往后放回去（名字、顺序、里面的引用和子合集都是删之前的样子）。
 * 删光了合集区自己就不出现了（SidebarCollections.tsx：没有合集时整个不画）
 */
export async function deleteAllCollections() {
  const list = collectionsStore.get().list;
  if (!list.length) return;
  const removed: { collection: unknown; index: number }[] = [];
  try {
    for (const collection of [...list].reverse()) {
      unnamed.delete(collection.id);
      const answer = await change('delete', { id: collection.id });
      if (answer.removed) removed.push({ collection: answer.removed, index: answer.index ?? 0 });
    }
  } catch (error) { fail(error); }
  if (!removed.length) return;
  const back = async () => { for (const each of [...removed].sort((a, b) => a.index - b.index)) await restoreCollection(each.collection, each.index); };
  toast(t('已删除 {0} 个合集', removed.length), { detail: t('文件都不动'), action: t('撤销'), onAction: () => void back() });
}

/**
 * 把文件放进合集（「添加到合集」的菜单、从文件夹拖进来）：已经在里面时不多出一行，定位到它，说一声；放进去了就让它看得见。返回放进去没有
 */
export async function addToCollection(id: string, file: string, place: Place = {}, name?: string): Promise<boolean> {
  try {
    const answer = await change('add', { id, file, ...place });
    if (answer.already) {
      locateInCollection(id, answer.already);
      toast(t('「{0}」已经在这个合集里', name ?? t('这份文档')), { detail: t('要换位置，直接拖动它'), routine: true });
      return false;
    }
    revealInCollection(id, answer.added);
    if (place.ref && (place.pos === 'inside' || place.pos === 'inside-start')) setExpandedKey(collectionKey(id, place.ref), true);
    return true;
  } catch (error) { fail(error); return false; }
}

/** 合集里拖动一项（调整位置：只改合集，文件不动）：从合集 id 挪到合集 to（同一个合集里的另一个子合集；没有时还在 id 里）的 place */
export async function moveInCollection(id: string, item: string, place: Place, to: string = id) {
  try {
    await change('move', { id, item, ...(to !== id ? { to } : {}), ...place });
    if (place.ref && (place.pos === 'inside' || place.pos === 'inside-start')) setExpandedKey(collectionKey(to, place.ref), true);
    else if (!place.ref && to !== id) setExpandedKey(collectionKey(to), true);
  } catch (error) { fail(error); }
}

/** 移出合集：只从这个合集里拿掉（它下面的项留在原处），文件不受影响；底部提示带撤销 */
export async function removeFromCollection(id: string, item: CollectionItem) {
  const title = collectionTitle(collectionOf(id));
  try {
    const answer = await change('remove', { id, item: item.key });
    toast(t('已把「{0}」移出「{1}」', itemName(item), title), { detail: t('文件不受影响'), action: t('撤销'), onAction: () => void restoreCollection(answer.before) });
  } catch (error) { fail(error); }
}

/** 默认新建位置：记住（folder 是 fp- 加文件夹 id，dir 是里面的文件夹，"" 是根），或不再记住（null） */
export async function setCollectionHome(id: string, home: { folder: string; dir: string; name: string } | null) {
  try { await change('home', { id, home }); } catch (error) { fail(error); }
}

/** 缺失的引用指向一个候选文件（缺失页的「指向它」）：它的历史接回来（服务器的 decide，和待确认的一样），引用不变 */
export async function repointReference(id: string, item: string, to: string) {
  try {
    await change('repoint', { id, item, to });
    return true;
  } catch (error) { fail(error); return false; }
}

/**
 * 在合集里新建（合集那一行、合集里一项的 ＋，选了位置以后）：在 folder 的 dir 里建一个真实的文件（Gallery 文档，未命名.html；
 * MF-17 起文件夹的 ＋ 弹菜单选种类，这里不问，还是 Gallery 文档），把它的引用放进合集（place：挂在哪一项下面，默认顶层的最后），马上打开，光标在大标题上。
 * remember：记住为这个合集的默认新建位置（选完就更新），false 且原来记着的：不再记住
 */
export async function createInCollection(id: string, where: { folder: string; dir: string; name: string }, { remember, place = {} }: { remember: boolean; place?: Place }) {
  await leaveReport();
  const collection = collectionOf(id);
  try {
    const doc = await api.folderNew(where.folder, where.dir, 'gallery-html');
    learnFolderDocs(where.folder, null, [doc]);
    if (remember) await change('home', { id, home: where });
    else if (collection?.home) await change('home', { id, home: null });
    await change('add', { id, file: doc.id, ...place });
    revealInCollection(id, doc.id);
    if (place.ref) setExpandedKey(collectionKey(id, place.ref), true);
    const entry = `~${where.folder}/${doc.id}`;
    await openReport(entry, { skipGuard: true });
    void editReportTitle(entry, { quiet: true });
  } catch (error) {
    fail(error);
    void loadCollections(); // 位置刚在外面没了：再读一次，下次点 ＋ 就会问放在哪
  }
}

/** 位置菜单里的一处：那个文件夹（fp-…）里的 dir，名字是「文件夹 › 里面 › 的文件夹」 */
export interface Spot { folder: string; dir: string; name: string; label: string }
/** 一处的名字：文件夹的名字接上里面各层 */
export const spotLabel = (name: string, dir: string) => [name, ...(dir ? dir.split('/') : [])].join(' › ');

/**
 * 在合集里新建时能选的位置（照设计稿第二版的位置菜单）：记住的位置（还能用时），合集里已有文档所在的文件夹（最多三个），每个添加的文件夹的根。
 * 移除了的、找不到的文件夹不列，也不重建
 */
export function spotsFor(collection: CollectionNode): Spot[] {
  const ws = workspaceStore.get();
  const spots: Spot[] = [];
  const add = (folder: string, dir: string) => {
    const info = ws.folders[folder];
    if (!info || info.loose || !info.there || info.replaced) return;
    if (spots.some(spot => spot.folder === folder && spot.dir === dir)) return;
    spots.push({ folder, dir, name: info.name, label: spotLabel(info.name, dir) });
  };
  if (collection.home?.ok) add(collection.home.folder, collection.home.dir);
  const dirs: { folder: string; dir: string }[] = [];
  const walk = (items: CollectionItem[]) => {
    for (const item of items) {
      if (item.kind === 'doc' && item.entry && item.folder && item.path) {
        const dir = item.path.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
        if (dir && !dirs.some(each => each.folder === item.folder && each.dir === dir)) dirs.push({ folder: item.folder, dir });
      }
      walk(item.children);
    }
  };
  walk(collection.items);
  for (const { folder, dir } of dirs.slice(0, 3)) add(folder, dir);
  for (const column of ws.meta.groups) if (column.folder) add(column.folder, '');
  return spots;
}

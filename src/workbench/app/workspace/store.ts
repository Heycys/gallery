import { toast } from '../components/Toast';
import { createStore } from '../lib/store';
import { storage } from '../lib/util';
import { KEYS } from '../../../shared/renamed-storage.mjs';
import * as api from './api';
import { emptyMeta, outlineOf, reconcile } from './meta';
import type { Column, ExtensionMeta, FolderEntryDoc, FolderInfo, PageMeta, Report, TrashEntry, UnifiedFacts, WorkspaceMeta } from './types';
import { PROJECT_ID, fileOfEntry, isFolderEntry, isFolderId } from '../../../shared/project-id.mjs';
import { mergeFavorites } from '../../../shared/favorite-merge.mjs';
import { headOrder, headPage } from '../../../shared/sidebar-head.mjs';
import { t } from '../../../shared/i18n/index.mjs';
import { followIconTheme } from '../state/iconTheme';

const ENTRY = new RegExp(`^~(${PROJECT_ID})/(.+)$`);

/**
 * 工作台数据：侧栏的栏、自定义页、回收区、文件夹，都以服务器为准，每次操作后重新读取；文件夹里的文档在侧栏展开一层时读到（learnFolderDocs）。
 * 收藏是这台浏览器上的偏好，存 localStorage；gallery favorite 写的那份在服务器上，读到时合并进来（刚加的出现、被拿掉的消失），浏览器里加的、拿掉的也告诉它。
 */
export interface WorkspaceState {
  status: 'loading' | 'ready' | 'offline';
  message?: string;
  /** 文件夹里读到过的文档，按条目 ~fp-<文件夹 id>/<文件 id>（learnFolderDocs） */
  reports: Record<string, Report>;
  meta: WorkspaceMeta;
  /** 自定义页，侧栏里的顺序（head 的顺序；没排过的按 gallery.json 的 pages.order，再按标题，在后面） */
  pages: PageMeta[];
  /** 侧栏头部各行的顺序：new（新建）、search（搜索）和每个自定义页的 @<slug>（shared/sidebar-head.mjs；读者拖出来的顺序记在工作区的目录文件里） */
  head: string[];
  trash: TrashEntry[];
  sandbox?: string;
  /** 扩展提供的栏（栏本身的位置在 meta.groups 里，group.extension 是它的 id）：名字、图标和条目来自 sidebar.json；栏名和一级顺序的修改写回该文件 */
  extensions: ExtensionMeta[];
  /** 文件夹（docs/folders.md）开着没有（沙盒里没有）：关着时没有「添加文件夹…」，也不画它们的栏 */
  foldersOn: boolean;
  /** 登记过的本地文件夹（按 id，fp- 加文件夹 id）：名字、路径、在不在；它们的栏在 meta.groups 里（group.folder）。单独打开的文件（2b，fp- 加文件 id，info.loose）也在这里，好像打开文件夹里的文档那样打开 */
  folders: Record<string, FolderInfo>;
  /** 有重号的页面 id，每个文件记一次所在文件夹（包括侧栏里没显示的）。 */
  /** 页面 id 重号的文件夹。null 表示登记表未能读全，保留完整链接。 */
  pageConflicts?: Record<string, string[]> | null;
  /** 单独打开的文件（2b：不在任何添加的文件夹里，gallery open/new 它的路径时单独登记）的 id，按名字；侧栏「临时文件」列哪几个、什么顺序看 recent */
  loose?: string[];
  /** 单独查看的文件（预览授权，媒体查看 P7：不在任何添加的文件夹里的图片、PDF、音视频，只读这一个文件）；侧栏「临时文件」列哪几个看 recent */
  previews?: api.PreviewGrant[];
  /**
   * 侧栏「临时文件」（0.5.2，src/shared/recent-files.mjs）：用户打开过的单独打开的文件和单独查看的文件，ids 是它们的键（fp-<文件 id>、pv-<id>），最近打开的在前，
   * 最多 limit 个；hidden：整栏藏起来了（侧栏空白处的右键菜单里有「显示临时文件」）。不在 ids 里的照样能在标签页里打开，只是不列
   */
  recent?: api.RecentFiles;
  /** 服务器说的默认文件夹（「我的文档」，阶段 3c）这类事实（GET outline 的 folders.unified）；还没读到时 null */
  unified?: UnifiedFacts | null;
}

const FAVORITES = KEYS.favorites;
/** 目录文件里的收藏上次读到的样子（和浏览器自己的一起合并：shared/favorite-merge.mjs） */
const SYNCED = `${KEYS.favorites}:synced`;

export const workspaceStore = createStore<WorkspaceState>({ status: 'loading', reports: {}, meta: emptyMeta(), pages: [], head: ['new', 'search'], trash: [], extensions: [], foldersOn: false, folders: {} });

const patch = (p: Partial<WorkspaceState>) => workspaceStore.set(s => ({ ...s, ...p }));

/**
 * 工作台自己改目录的次数（updateMeta）：读目录的那一阵里又改了（拖动栏标题、收藏……，它的写回还在路上），读到的就是改之前的，
 * 不拿它盖掉侧栏（不然拖过去的栏会跳回去，再跳过来）；栏和收藏用侧栏自己的。写回之后服务器会再说一声，那时再读
 */
let edits = 0;
/** 同样的道理，头部的顺序：拖完写回还在路上时读到的是拖之前的，不拿它盖掉 */
let headEdits = 0;

/**
 * 文件夹里侧栏读到过的文档（按条目 ~fp-<文件夹 id>/<文件 id>，docs/folders.md）：它们不随目录一起读，侧栏展开一层时读到
 * （state/folders.ts），地址栏里打开一篇时单独读（folderDoc）。放进 reports，打开、标题、地址都走它
 */
const folderDocs: Record<string, Report> = {};
/**
 * folderDocs 按层分好（文件树计划的 ②）：<文件夹 id>\n<那一层> → 那一层里的条目。读到一层时只看那一层的，不再把知道的每一篇都和读到的每一篇比一遍
 * （一个十六万篇的文件夹，展开一层要比上亿次）。只经过下面的 putFolderDoc、dropFolderDoc 改
 */
const folderLevels = new Map<string, Set<string>>();
const levelKey = (id: string | undefined, rel: string | undefined) => `${id ?? ''}\n${rel?.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : ''}`;
function dropFolderDoc(key: string) {
  const known = folderDocs[key];
  if (!known) return;
  const level = levelKey(known.workspace, known.rel);
  const set = folderLevels.get(level);
  set?.delete(key);
  if (set && !set.size) folderLevels.delete(level);
  delete folderDocs[key];
}
function putFolderDoc(key: string, report: Report) {
  dropFolderDoc(key);
  folderDocs[key] = report;
  const level = levelKey(report.workspace, report.rel);
  let set = folderLevels.get(level);
  if (!set) folderLevels.set(level, (set = new Set()));
  set.add(key);
}
/** 文件名去掉扩展名：页面的大标题、标签页的标题用它 */
const stemOf = (name: string) => (name.lastIndexOf('.') > 0 ? name.slice(0, name.lastIndexOf('.')) : name);
/** 本地文件夹 id 里 dir 那一层读到了这些文档（dir 为 null：只是又知道了这几篇，不替换那一层的）：放进 reports，那一层里已经没有的拿掉 */
export function learnFolderDocs(id: string, dir: string | null, docs: FolderEntryDoc[]) {
  const entry = (doc: FolderEntryDoc) => `~${id}/${doc.id}`;
  const changed: Record<string, Report | null> = {};
  if (dir !== null) {
    const read = new Set(docs.map(entry));
    for (const key of folderLevels.get(`${id}\n${dir}`) ?? []) {
      const report = folderDocs[key];
      // 侧栏不列的（A3，unlisted）不在任何一层里：那一层重新读时留着，单独问它（state/folders.ts reloadFolder）
      if (report && report.workspace === id && !report.unlisted && !read.has(key)) changed[key] = null;
    }
  }
  for (const doc of docs) {
    // 图标：表情和图标页签的图标照 Gallery 文档的画法（PageIcon）；文件夹状态目录里的图只在侧栏那一行画（SidebarFolder.tsx 自己取）
    const icon = doc.icon && !doc.icon.startsWith('assets/') ? doc.icon : undefined;
    const report: Report = { slug: entry(doc), title: stemOf(doc.name), description: '', kind: 'folder', workspace: id, name: doc.name, rel: doc.path, format: doc.format, ...(icon ? { icon } : {}), ...(doc.large ? { large: true } : {}), ...(doc.unlisted ? { unlisted: doc.unlisted, ...(doc.unlistedAt ? { unlistedAt: doc.unlistedAt } : {}) } : {}) };
    const known = folderDocs[report.slug];
    // FA4: a file opened by itself whose page asked for a file beside it (features/report/DocNotice.tsx). Kept once known: what learns it without the
    // server's facts (the sidebar's loose row, a tab's resolve, a favorite) does not know, and its runtime never forgets it (added to a
    // folder, it is that folder's, another entry)
    if (doc.looseBlocked || known?.looseBlocked) report.looseBlocked = true;
    // its format too: an .html found a Gallery document as it is opened (2a: lazy detection), or a plain page again
    if (!known || known.title !== report.title || known.rel !== report.rel || known.name !== report.name || known.icon !== report.icon || known.format !== report.format || Boolean(known.large) !== Boolean(report.large) || known.unlisted !== report.unlisted || known.unlistedAt !== report.unlistedAt) changed[report.slug] = report;
    else if (Boolean(known.looseBlocked) !== Boolean(report.looseBlocked)) changed[report.slug] = report;
  }
  const keys = Object.keys(changed);
  if (!keys.length) return;
  for (const key of keys) { if (changed[key]) putFolderDoc(key, changed[key]!); else dropFolderDoc(key); }
  workspaceStore.set(s => {
    const reports = { ...s.reports };
    for (const key of keys) { if (changed[key] && s.folders[id]) reports[key] = changed[key]!; else delete reports[key]; }
    return { ...s, reports };
  });
}

/**
 * 本地文件夹 id 里这几篇没了（条目 ~fp-<文件夹 id>/<文件 id>：单独问它时文件夹说找不到，移至回收站、删了、移出了文件夹，5a-T）：从 reports 拿掉。
 * 侧栏读到的那几层重新读时拿掉的是那一层里的（learnFolderDocs）；这里是那几层管不到的、单独知道的几篇（state/folders.ts reloadFolder）
 */
export function forgetFolderDocs(id: string, slugs: string[]) {
  const gone = slugs.filter(slug => folderDocs[slug]?.workspace === id);
  if (!gone.length) return;
  for (const slug of gone) dropFolderDoc(slug);
  workspaceStore.set(s => {
    const reports = { ...s.reports };
    for (const slug of gone) delete reports[slug];
    return { ...s, reports };
  });
}

/**
 * 收藏里本地文件夹的文档（3f）：它的文件被移到另一个文件夹、记录并进了另一条时，服务器把存着的条目改成它现在的（favorites.json），这台浏览器自己的
 * 那份（和上次读到的那份）也要照样改名，原地换、顺序不变，免得合并时当成一个拿掉、一个新加（排到最后）。aliases：文件 id（旧的、并进去的）→ 现在的条目，
 * GET favorites 读到时记下（state/favorites.ts knowFavoriteFiles）；读目录时再加上服务器那份里的（同一个文件 id、前缀换了的）
 */
const favoriteAliases = new Map<string, string>();
/** 条目 entry 现在叫什么（不是文件夹文档的、不知道的照旧）；served：服务器那份收藏 */
function favoriteNow(entry: string, served: string[] = []): string {
  const file = isFolderEntry(entry) ? fileOfEntry(entry) : null;
  if (!file) return entry;
  return served.find(each => fileOfEntry(each) === file) ?? favoriteAliases.get(file) ?? entry;
}
const followed = (list: string[], served?: string[]) => [...new Set(list.map(entry => favoriteNow(entry, served)))];
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((entry, i) => entry === b[i]);
/**
 * GET favorites 读到了收藏里文件夹文档现在的条目（state/favorites.ts）：记下别名，侧栏、这台浏览器的收藏和上次读到的那份都原地改名
 * （aliases：文件 id → 现在的条目）
 */
export function followFavorites(aliases: Map<string, string>) {
  for (const [file, entry] of aliases) favoriteAliases.set(file, entry);
  const meta = workspaceStore.get().meta;
  const next = followed(meta.favorites);
  if (!sameList(next, meta.favorites)) {
    patch({ meta: { ...meta, favorites: next } });
    storage.set(FAVORITES, next);
  }
  const seen = storage.get<string[]>(SYNCED);
  if (seen) {
    const after = followed(seen);
    if (!sameList(after, seen)) storage.set(SYNCED, after);
  }
}

/** 重新读取；并发的刷新合并成一次 */
let refreshing: Promise<void> | null = null;
export function refreshWorkspace(): Promise<void> {
  refreshing ??= (async () => {
    try {
      const seen = edits;
      const seenHead = headEdits;
      const { outline = {}, pages = [], head = headOrder(null, pages.map(page => page.slug)), trash = [], extensions = [], sandbox, favorites: served, folders: local = { on: false, list: {}, loose: {} }, iconTheme } = await api.outline();
      // 文件图标的主题（设置 › 组件列表 › 文件图标）：换了就取新的那一套（state/iconTheme.ts）
      followIconTheme(iconTheme);
      // 本地文件夹里文档的收藏（3f）：服务器改了名的（文件移到了别的文件夹），浏览器这边的两份先原地跟上，再合并
      const kept = followed(storage.get<string[]>(FAVORITES) ?? [], served);
      // 目录文件里的收藏（旧一点的服务器没有）合并进浏览器自己的；只在浏览器里有的，推给目录文件
      const merged = served ? mergeFavorites({ local: kept, seen: followed(storage.get<string[]>(SYNCED) ?? [], served), server: served }) : null;
      const saved = merged ? merged.favorites : kept;
      const meta = reconcile(edits === seen ? { favorites: saved, groups: outline.groups } : workspaceStore.get().meta);
      const looseList = local.loose ?? {};
      // 默认文件夹那一栏叫「我的文档」（界面的语言；文件夹本来的名字在路径里）
      const mine = local.unified?.default?.id;
      const list = mine && local.list[mine] ? { ...local.list, [mine]: { ...local.list[mine], name: t('我的文档'), isDefault: true } } : local.list;
      const known = { ...list, ...looseList };
      // 文件夹里侧栏读到过的文档（learnFolderDocs）：文件夹已经移除了的不要
      const shownDocs = Object.fromEntries(Object.entries(folderDocs).filter(([, report]) => local.on && known[report.workspace ?? '']));
      // 单独查看的文件（预览授权，媒体查看 P7）：在下面那次之前，读到列表时地址上的 #~pv-<id> 已经认得
      patch({ previews: local.on ? local.previews ?? [] : [], recent: local.on ? local.recent : undefined });
      patch({ status: 'ready', message: undefined, reports: shownDocs, foldersOn: local.on, unified: local.unified ?? null, folders: known, pageConflicts: local.pageConflicts, loose: Object.keys(looseList).sort((a, b) => (looseList[a].name < looseList[b].name ? -1 : 1)), meta, pages, head: headEdits === seenHead ? head : headOrder(workspaceStore.get().head, pages.map(page => page.slug)), trash: trash.map(entry => ({ ...entry, kind: entry.kind ?? 'page' })), extensions, sandbox });
      if (meta.favorites.length !== saved.length || merged) storage.set(FAVORITES, meta.favorites);
      if (served) {
        storage.set(SYNCED, served);
        const push = merged!.push.filter((slug: string) => meta.favorites.includes(slug));
        const drop = merged!.drop.filter((slug: string) => !meta.favorites.includes(slug));
        if (push.length || drop.length) void api.setFavorites({ ...(push.length ? { add: push } : {}), ...(drop.length ? { remove: drop } : {}) }).catch(() => {});
      }
    } catch (error) {
      patch({ status: 'offline', message: (error as Error).message });
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** 等已经在读的那次读完，再读一次：服务器说变了的时候，正在读的那次可能是变之前开始的 */
export async function refreshWorkspaceAfresh(): Promise<void> {
  if (refreshing) await refreshing;
  return refreshWorkspace();
}

// 正在写回服务器的目录：工作区变了的通知（live.ts）等它们都写完再读，免得读到写之前的目录、侧栏闪回去
let saving = 0;
let saved: (() => void)[] = [];
/** 工作台自己改的目录都写回服务器之后 */
export const outlineSaved = () => (saving === 0 ? Promise.resolve() : new Promise<void>(resolve => saved.push(resolve)));

// 目录的写回排成一队，一次写完再写下一次：每次都带着它改之前的目录（base），服务器按它判断这期间别处有没有写过
let queue: Promise<void> = Promise.resolve();
const TRIES = 3;

/**
 * 写回一次栏的改动：from 是改之前的栏，to 是改完的。服务器上的已经不是 from（别的标签页刚写过，
 * 事件流的通知还在路上或者断开了）时服务器不写、答 stale：重新读一次，把同一个改动（fn）做在读到的目录上再写，
 * 最多试 3 次，那次改动就不会被这里写回的栏抹掉。别的失败按服务器重新读取。
 */
type Tree = Pick<WorkspaceMeta, 'groups'>;
const treeOf = ({ groups }: WorkspaceMeta): Tree => ({ groups });
async function saveChange(fn: (meta: WorkspaceMeta) => WorkspaceMeta | null, from: Tree, to: Tree, tries = TRIES): Promise<void> {
  try {
    await api.saveOutline(outlineOf(to), outlineOf(from));
  } catch (error) {
    if ((error as { reason?: string }).reason === 'stale' && tries > 1) {
      await refreshWorkspaceAfresh();
      const fresh = workspaceStore.get();
      if (fresh.status !== 'ready') return;
      const again = fn(fresh.meta);
      if (!again || again.groups === fresh.meta.groups) return;
      edits++;
      patch({ meta: again });
      return saveChange(fn, treeOf(fresh.meta), treeOf(again), tries - 1);
    }
    toast(t('目录没有保存：{0}', (error as Error).message));
    void refreshWorkspace();
  }
}

/**
 * 修改目录（栏的顺序、收藏，不碰文件）；fn 返回 null 表示操作无效。
 * 栏写回服务器（saveChange：别处刚改过就在改过的目录上再做一次），写失败就按服务器重新读取；收藏存这台浏览器，也告诉服务器。
 */
export function updateMeta(fn: (meta: WorkspaceMeta) => WorkspaceMeta | null): boolean {
  const before = workspaceStore.get().meta;
  const next = fn(before);
  if (!next) return false;
  patch({ meta: next });
  if (next.groups !== before.groups) {
    edits++;
    saving++;
    queue = queue.then(() => saveChange(fn, treeOf(before), treeOf(next))).catch(() => {}).finally(() => {
      if (--saving > 0) return;
      const waiting = saved;
      saved = [];
      waiting.forEach(resolve => resolve());
    });
  }
  if (next.favorites !== before.favorites) {
    storage.set(FAVORITES, next.favorites);
    const add = next.favorites.filter(slug => !before.favorites.includes(slug));
    const remove = before.favorites.filter(slug => !next.favorites.includes(slug));
    if (add.length || remove.length) void api.setFavorites({ add, remove }).catch(() => {});
  }
  return true;
}

/** 文档在侧栏、标签页、面包屑、搜索里的名字：它的标题，标题是空的（未命名的文档）就是「未命名文档」 */
export const reportTitle = (r: Report | undefined, fallback = t('未命名文档')) => (r?.title ?? '').trim() || fallback;

/**
 * 文件夹里的文档的条目（~fp-<文件夹 id>/<文件 id>）拆开：ws 是文件夹的 id，slug 是文件 id（它的链接、地址按同样的方式算，shared/project-id.mjs）。
 * 扩展的条目（~<扩展 id>/<条目 id>）也认得这个样子，用的人自己再看 ws 是哪种
 */
export const draftParts = (entry: string) => {
  const match = ENTRY.exec(entry);
  return match ? { ws: match[1], slug: match[2] } : null;
};
/** 这一条是不是本地文件夹里的文档（docs/folders.md）：~fp-<文件夹 id>/<文件 id> */
export const isFolderDoc = (slug: string | null | undefined) => typeof slug === 'string' && isFolderId(draftParts(slug)?.ws);

/**
 * 一栏显示的名字：扩展的栏是扩展自己起的名字，文件夹的栏是文件夹的名字（默认文件夹是「我的文档」），读者起过名的用读者的；都不是时 id
 */
export const columnTitle = (column: Column | undefined, ws: WorkspaceState = workspaceStore.get()) => {
  if (column?.extension) return ws.extensions.find(extension => extension.id === column.extension)?.title ?? column.extension;
  // 文件夹的栏：读者在栏的菜单里改过名字（只是侧栏里的名字，2026-12-13）就是它，没改过是文件夹的名字
  if (column?.folder) return column.title || (ws.folders[column.folder]?.name ?? column.folder);
  if (column?.title) return column.title;
  return column?.id ?? '';
};
/**
 * 一栏在侧栏里显示不显示：文件夹的栏在文件夹开着、登记着时；扩展的栏没被移除时。服务器留着的「文档」那一栏和 0.5.0 之前读者建的栏不显示
 */
export const columnShown = (column: Column, ws: WorkspaceState = workspaceStore.get()) => {
  if (column.folder) return ws.foldersOn && Boolean(ws.folders[column.folder]);
  return Boolean(column.extension);
};
/** 文件夹的路径或扩展 sidebar.json 的路径（光标停在栏名上约 1 秒时提示）；别的栏没有 */
export const columnPath = (column: Column | undefined, ws: WorkspaceState = workspaceStore.get()) => {
  if (column?.extension) return ws.extensions.find(extension => extension.id === column.extension)?.file ?? null;
  if (column?.folder) return ws.folders[column.folder]?.root ?? null;
  return null;
};

/** 自定义页（按 slug），没有时 undefined */
export const pageOf = (slug: string, ws: WorkspaceState = workspaceStore.get()) => ws.pages.find(page => page.slug === slug);
/** 自定义页按侧栏头部的顺序 */
export const pagesInHead = (ws: WorkspaceState = workspaceStore.get()) => ws.head.map(key => headPage(key)).filter((slug): slug is string => Boolean(slug)).map(slug => pageOf(slug, ws)).filter((page): page is PageMeta => Boolean(page));
/** 侧栏头部第一个自定义页（地址里什么都没有时打开它，点字标也是它）；没有页时 null */
export const firstPage = (ws: WorkspaceState = workspaceStore.get()) => pagesInHead(ws)[0] ?? null;

/**
 * 侧栏头部换了顺序（拖动一行之后的整个顺序）：先在侧栏里换好，再写回工作区的目录文件（POST head）；
 * 写回没成功时说一声，重新读（回到服务器那边的顺序）
 */
export async function setHead(head: string[]) {
  headEdits++;
  patch({ head });
  try {
    await api.setHead(head);
  } catch (error) {
    toast((error as Error).message || t('操作失败'));
    headEdits++;
    await refreshWorkspace();
  }
}
/** 自定义页的标题（page.json 的，没写时是 slug） */
export const pageTitle = (page: PageMeta | undefined) => (page?.title ?? '').trim() || page?.slug || t('未命名页面');


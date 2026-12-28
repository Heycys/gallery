import type { MouseEvent } from 'react';
import type { MenuEntry } from '../../components/Menu';
import { openMenu } from '../../components/Popover';
import { collectionsStore } from '../../state/collections';
import { allFilesOf, treeStore } from '../../state/tree';
import { newCollection } from '../../workspace/collections';
import { collapseFolderColumn, expandFolderColumn, folderColumnHasFolders } from '../../workspace/commands';
import { columnShown, workspaceStore } from '../../workspace/store';
import { canImport, openImport } from '../transfer/TransferDialogs';
import { setTempFiles } from '../../workspace/commands';
import { collectionsShown } from './collectionMenus';
import { localFolderEntry } from './FolderForm';
import { startRename } from './RenameInput';
import { collapseAllCollections, expandAllCollections } from './SidebarCollections';
import { setExtensionExpanded } from './SidebarExtension';
import { extensionKey } from '../../../../shared/extension-sidebar.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 侧栏空白处的右键菜单（用户 2026-12-17：「侧栏空白处不再弹浏览器默认右键，改成 Gallery 菜单」；docs/workbench.md「The sidebar's blank」）。
 * 空白处是整个侧栏（Sidebar.tsx 的 .sb-inner）里不在行、栏头、选项卡、按钮上的地方：顶上一行字标和搜索之间、选项卡那一行的右边、栏和栏之间、最后一行下面一直到底部、
 * 底部「设置」和外观按钮之间（视觉检查 2026-12-17：原来只挂在滚动区上，另外三处还是浏览器的菜单）；行、栏头、选项卡照旧是它们自己的菜单，在那里不出这一个。
 * 桌面版顶上那一行是拖窗口的地方（desktop-frame.css），0.5.5 起右键也是这一个（原来是系统的窗口菜单：desktop/main/titlebar.cjs）
 * 两组：添加文件夹…（沙盒里、本地文件夹关着时没有）、导入为 Gallery 文档…（导入到「我的文档」，不在时侧栏里第一个文件夹，对话框里照旧能换：
 * TransferDialogs.tsx openImport；一个文件夹也没有时没有）/ 新建合集（有合集的地方才有：collectionsShown；建好就在合集区那一行上改名，合集区随之出现）、
 * 全部折叠 ⇄ 全部展开（一行原地换，点了菜单不关，Menu.tsx 的 flip：侧栏里有展开着的文件夹、子页面、合集、扩展的条目时是「全部折叠」，都收着时是「全部展开」；
 * 什么都展不开时没有这一项）/ 显示临时文件（0.5.2，排查记录 3.3：只在「临时文件」那一节藏起来了时有，在末项「全部折叠」下面先加一条分隔线；点了整栏回来，
 * 这一项和那条线也就没了；记录的顺序和上限没变过）
 */

/** 侧栏里显示着的几处：文件夹的栏（「全部文件」的另记）、扩展的栏、合集区 */
function places() {
  const ws = workspaceStore.get();
  const tree = treeStore.get();
  const folders = ws.meta.groups.flatMap(column => (column.folder && columnShown(column, ws) ? [column.folder] : []));
  const extensions = ws.meta.groups.flatMap(column => (column.extension && columnShown(column, ws) ? [column.extension] : []));
  return { folders, allFiles: folders.filter(id => allFilesOf(tree, id)), extensions, collections: collectionsShown() && collectionsStore.get().list.length > 0 };
}

/** 侧栏里有没有展开着的：显示着的栏里的文件夹、子页面（键 <文件夹 id>:<路径>），扩展的条目（~<扩展>/<条目>），合集（coll:…） */
export function sidebarOpen(): boolean {
  const { folders, extensions, collections } = places();
  return Object.keys(treeStore.get().expanded).some(key =>
    folders.some(id => key.startsWith(`${id}:`)) || extensions.some(id => key.startsWith(extensionKey(id, ''))) || (collections && key.startsWith('coll:')));
}

/** 有没有能展开的：「文档」那样列着、有文件夹或子页面的栏（「全部文件」的栏不全部展开，和栏的菜单一样），扩展的栏，合集 */
function sidebarExpandable(): boolean {
  const { folders, allFiles, extensions, collections } = places();
  return folders.some(id => !allFiles.includes(id) && folderColumnHasFolders(id)) || extensions.length > 0 || collections;
}

/** 全部折叠：每一栏、合集区、扩展里展开着的都收起（栏和合集区本身收没收起不动） */
function collapseSidebar() {
  const { folders, extensions, collections } = places();
  folders.forEach(collapseFolderColumn);
  extensions.forEach(id => setExtensionExpanded(id, false));
  if (collections) collapseAllCollections();
}

/** 全部展开：每个「文档」那样列着的文件夹栏照它自己的「全部展开」一层层读开（commands.ts expandFolderColumn），扩展的条目、合集都展开 */
async function expandSidebar() {
  const { folders, allFiles, extensions, collections } = places();
  if (collections) expandAllCollections();
  extensions.forEach(id => setExtensionExpanded(id, true));
  await Promise.all(folders.filter(id => !allFiles.includes(id) && folderColumnHasFolders(id)).map(id => expandFolderColumn(id)));
}

export function blankMenuEntries(anchor: HTMLElement, point?: { x: number; y: number }): MenuEntry[] {
  const first: MenuEntry[] = [
    ...localFolderEntry(() => anchor, 'sidebar-blank', point),
    ...(canImport() ? [{ icon: 'importIn' as const, label: t('导入为 Gallery 文档…'), tip: t('Markdown、Word、PDF 等文件变成「我的文档」里的 Gallery 文档，对话框里可以换位置'), onSelect: openImport }] : []),
  ];
  const second: MenuEntry[] = [
    ...(collectionsShown() ? [{ icon: 'plus' as const, label: t('新建合集'), onSelect: () => void newCollection().then(id => { if (id) startRename(id, 'coll'); }) }] : []),
    ...(sidebarOpen() || sidebarExpandable() ? [{
      kind: 'flip' as const, key: 'fold', value: sidebarOpen,
      on: { icon: 'collapseAll' as const, label: t('全部折叠') }, off: { icon: 'expandAll' as const, label: t('全部展开') },
      onChange: (open: boolean) => (open ? expandSidebar() : collapseSidebar()),
    }] : []),
  ];
  const ws = workspaceStore.get();
  const third: MenuEntry[] = ws.foldersOn && ws.recent?.hidden ? [{ icon: 'eye', label: t('显示临时文件'), onSelect: () => void setTempFiles({ hidden: false }) }] : [];
  const groups = [first, second, third].filter(group => group.length);
  return groups.flatMap((group, index) => (index ? [{ kind: 'sep' as const }, ...group] : group));
}

/**
 * 侧栏的右键（Sidebar.tsx 的 .sb-inner）：落在行、栏头、选项卡、按钮、输入框、提示、扩展放进来的东西上的不管（它们自己的菜单已经开了，或照旧是浏览器的），
 * 别处挡住浏览器的菜单、开这一个（在光标处）
 */
export function onSidebarBlankMenu(e: MouseEvent<HTMLDivElement>) {
  if (e.defaultPrevented) return;
  if ((e.target as Element).closest('.row, .sec-head, .sb-tab, button, a, input, textarea, [contenteditable], .row-rename, .sb-note, .mig-note, .gallery-extension-anchor')) return;
  const point = { x: e.clientX, y: e.clientY };
  const entries = blankMenuEntries(e.currentTarget, point);
  if (!entries.length) return;
  e.preventDefault();
  openMenu(e.currentTarget, entries, { ownerKey: 'sidebar-blank', point });
}

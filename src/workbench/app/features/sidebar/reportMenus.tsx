import type { MenuEntry } from '../../components/Menu';
import { extensionEntry } from '../../state/navigation';
import { openElsewhereEntries } from './openMenus';
import {
  copyLinkUrl, copyPagePath, openInBrowser, restoreDefaultCards, revealFolder,
  deleteExtension, trashCustomPage,
} from '../../workspace/commands';
import { pageOf } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';

type MaybeEntry = MenuEntry | false;
const compact = (list: MaybeEntry[]) => list.filter(Boolean) as MenuEntry[];
/** 分隔线只在两组之间：紧跟标题、紧跟另一条分隔线、在最后的不要（有的项不出现时，它两边的线不叠成两条） */
const tidy = (list: MenuEntry[]) => {
  const out: MenuEntry[] = [];
  for (const entry of list) {
    const last = out[out.length - 1];
    if (entry.kind === 'sep' && (!last || last.kind === 'sep' || last.kind === 'head')) continue;
    out.push(entry);
  }
  while (out.length && out[out.length - 1].kind === 'sep') out.pop();
  return out;
};

/**
 * 自定义页的菜单（侧栏头部那个选项卡的菜单：点打开着的那一个、右键哪一个都是；和顶栏右上角的 ···，同一个函数，项一样；头「自定义页」只在顶栏的，用户 2026-12-05）：重命名、
 * 更换图标（只在侧栏选项卡的菜单里，onChangeIcon：选项卡上的图标不是单独的按钮，和「选项卡」块标签菜单里的「编辑图标」一样，图标选择器开在那个选项卡的图标下面，SidebarHead.tsx）、
 * 一条分隔线，复制路径（page.html 在这台电脑上的位置，好直接告诉 Agent 改哪一页）、在文件夹中显示（它的 pages/<slug>/）、在右侧打开，桌面版再有在新窗口中打开（openMenus.ts；
 * 分组和文档那一行的菜单一样：重命名一组，复制路径、在文件夹中显示、到别处打开一组，menu-tidy 的视觉检查 2026-12-17：浏览器版原来「在右侧打开」一个人一组）；
 * 开新标签的那一项只在顶栏的（inTopbar）：桌面版的在新标签页中打开、浏览器版的在新标签页打开（浏览器的新标签页）
 * （用户 2026-12-16 第 15 条、12-17 第 54 条让侧栏选项卡的右键里去掉它们，顶栏的不在那两条里）；一条分隔线，新建页面（一个空白页，放在这一页后面，
 * 中间说让 Agent 来写）和有默认卡片的页（page.json 的 defaultCards，默认首页有）的恢复默认卡片；再一条分隔线，红字的移到回收区（首页也一样，
 * 能从回收区恢复）。顶栏的（inTopbar）第一项是添加自定义块（onAddCard：页面连上、有画布、能回答 add-card 时才有，和别的项一样的普通菜单项，
 * 没有颜色；它下面一条分隔线，打开的是这一页的卡片库，所以侧栏的选项卡上没有）。页上的内容归 Agent 写、页不在文档树里，
 * 所以没有创建副本、移动到，也没有「链接到…」
 */
export function pageMenuEntries(slug: string, { inTopbar = false, onRename, onChangeIcon, onAddCard, onNewPage }: { inTopbar?: boolean; onRename: () => void; onChangeIcon?: () => void; onAddCard?: () => void; onNewPage: () => void }): MenuEntry[] {
  const defaults = Boolean(pageOf(slug)?.defaultCards);
  return tidy(compact([
    inTopbar && { kind: 'head', label: t('自定义页') },
    inTopbar && onAddCard !== undefined && { icon: 'plus', label: t('添加自定义块'), onSelect: onAddCard },
    inTopbar && onAddCard !== undefined && { kind: 'sep' },
    { icon: 'rename', label: t('重命名'), onSelect: onRename },
    onChangeIcon !== undefined && { icon: 'smile', label: t('更换图标'), onSelect: onChangeIcon },
    { kind: 'sep' },
    { icon: 'fileCode', label: t('复制路径'), tip: t('这一页在电脑上的位置，可以直接告诉 Agent'), onSelect: () => copyPagePath(slug) },
    { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolder({ page: slug }) },
    ...openElsewhereEntries({ kind: 'page', slug }, { newTab: inTopbar }),
    { kind: 'sep' },
    { icon: 'compose', label: t('新建页面'), tip: t('一个空白页，放在这一页后面，让 Agent 来写'), onSelect: onNewPage },
    defaults && { icon: 'restore', label: t('恢复默认卡片'), tip: t('把缺的默认卡片放回空位，别的不动'), onSelect: () => void restoreDefaultCards(slug) },
    { kind: 'sep' },
    { icon: 'trash', label: t('移到回收区'), danger: true, onSelect: () => void trashCustomPage(slug) },
  ]));
}

/**
 * 扩展条目菜单：有网址的可打开/复制网址，一级条目可确认删除整棵子树；共用 sidebar.json 写回流程。头（扩展的名字）只在顶栏的（inTopbar），侧栏的行里没有（用户 2026-12-05）。
 */
export function extensionMenuEntries(key: string, { inTopbar = false }: { inTopbar?: boolean } = {}): MenuEntry[] {
  const found = extensionEntry(key);
  const url = found?.entry.url ?? '';
  const root = found?.extension.entries.some(entry => entry.id === found.entry.id);
  return tidy(compact([
    inTopbar && { kind: 'head', label: found?.extension.title ?? t('扩展') },
    url && !inTopbar && { icon: 'web', label: t('在浏览器中打开'), onSelect: () => openInBrowser(url) },
    url && { icon: 'copy', label: t('复制网址'), onSelect: () => copyLinkUrl(url) },
    ...(url ? openElsewhereEntries({ kind: 'extension', slug: key }, { newTab: inTopbar }) : []),
    root && url && { kind: 'sep' },
    root && { icon: 'trash', label: t('删除页面'), danger: true, disabled: !found?.extension.revision, onSelect: () => void deleteExtension(found!.extension.id, found!.entry.id) },
  ]));
}

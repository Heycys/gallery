import type { MenuEntry } from '../../components/Menu';
import { navStore } from '../../state/navigation';
import { splitStore } from '../../state/split';
import { toSide } from '../../state/splitNav';
import { desktopWindow, openInNewTab, openInSide, openInWindow } from '../../state/tabOpen';
import { identityOf, type TabTarget } from '../../state/tabs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 一行的菜单里「到别处打开」的几项（侧栏里文档那一行、收藏、合集里的文档、单独打开的文件、自定义页的选项卡和顶栏的 ···、扩展的条目，state/tabOpen.ts）：
 * 先是「在右侧打开」（分屏 SV5：没分屏时开出第二栏，分屏时开在不是焦点的那一栏，它在左边时说「在左侧打开」；开着的就是它、没分屏时灰着），桌面版、浏览器版都有
 * （浏览器版从用户 2026-12-17 第 45 条起）。然后：
 * - 侧栏里（侧栏每一行的 ··· 和右键、「首页」和别的自定义页的选项卡的右键）没有开新标签的那一项：用户 2026-12-16 让侧栏页面树每一行的 ··· 和「首页」的右键里
 *   去掉桌面版的「在新标签页中打开」（第 15 条），2026-12-17 又让网页版的「在新标签页打开」（浏览器的新标签页）也彻底去掉、只留「在右侧打开」（第 54 条）；
 *   开新标签是 Ctrl/⌘+点击、中键、双击（两边一样，tabOpen.ts）和桌面版菜单的「文件 › 在新标签页中打开…」（Ctrl/⌘+T）。桌面版再有「在新窗口中打开」（外壳开一个新的 Gallery 窗口）。
 * - 顶栏右上角的 ···（自定义页的、扩展条目的：newTab）不是侧栏的菜单，照旧有：桌面版「在新标签页中打开」（这个窗口的，已经开着就换过去）和「在新窗口中打开」，
 *   浏览器版「在新标签页打开」（浏览器的新标签页，一个完整的工作台）
 */
/** use：还没有文件 id 的一篇（0.5.4，SidebarFolder.tsx FolderDocRow）：选了才按路径登记，再用它的条目做（没给时就是 target） */
export function openElsewhereEntries(target: Pick<TabTarget, 'kind' | 'slug'>, { newTab = false, use = act => act(target) }: { newTab?: boolean; use?: (act: (target: Pick<TabTarget, 'kind' | 'slug'>) => void) => void } = {}): MenuEntry[] {
  const shown = navStore.get().current;
  // 没分屏、要开的就是正显示着的这一个：没有哪一边可开（同一个文件的另一种视图并排是文档视图和源码那几项的事）
  const here = !splitStore.get().other && Boolean(shown) && identityOf(shown!) === identityOf(target as TabTarget);
  const side: MenuEntry = { icon: 'splitRight', label: toSide() === 'left' ? t('在左侧打开') : t('在右侧打开'), disabled: here, onSelect: () => use(one => void openInSide(one)) };
  if (!desktopWindow()) return newTab ? [side, { icon: 'external', label: t('在新标签页打开'), onSelect: () => use(one => openInWindow(one)) }] : [side];
  return [
    side,
    ...(newTab ? [{ icon: 'tabNew', label: t('在新标签页中打开'), onSelect: () => use(one => void openInNewTab(one)) } satisfies MenuEntry] : []),
    { icon: 'external', label: t('在新窗口中打开'), onSelect: () => use(one => openInWindow(one)) },
  ];
}

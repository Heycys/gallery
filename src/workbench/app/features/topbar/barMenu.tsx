import type { MouseEvent } from 'react';
import type { MenuEntry } from '../../components/Menu';
import { openMenu } from '../../components/Popover';
import { closeOtherTabs, navStore } from '../../state/navigation';
import { canReopen, reopenClosedTab } from '../../state/reopenTab';
import { groupOf, PANES, splitStore, type PaneId } from '../../state/split';
import { focusPane, keysTo } from '../../state/splitNav';
import { tabsStore } from '../../state/tabs';
import { workspaceStore } from '../../workspace/store';
import { openQuickOpenInNewTab, openQuickOpenToSide } from '../search/SearchModal';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 顶栏空白处的右键菜单（0.5.5，用户：「顶栏空白处右键支持出现选项卡，里面有一些常见的选项，例如重新打开关闭的标签页等」；docs/workbench.md
 * 「The top bar's blank」），和侧栏空白处的（../sidebar/blankMenu.tsx）一样的做法：App.tsx 的 .main 上一处听，单栏、分屏的每一条、文件视图、自定义页、
 * 扩展的顶栏都算；落在标签、按钮、面包屑、输入框、扩展放进来的东西上的不管（它们自己的菜单，或照旧）。
 * 桌面版顶栏空着的地方是拖窗口的：Windows 上那里的右键原来是系统的窗口菜单，外壳知道页面有自己的菜单（desktopFrame.ts 的 menu）就让给页面，
 * 页面照样收到 contextmenu（desktop/main/titlebar.cjs）。
 * 就这四项，有哪些不随状态变，做不了的灰着（用户 2026-12-28：“重新打开标签页，关闭其他标签页，下划线，新标签页...，向右分屏...，就这些”）：
 * 重新打开标签页（刚关掉的，state/reopenTab.ts）、关闭其他标签页（留下这一栏显示着的）/ 新标签页…（桌面菜单 Ctrl/⌘+T 的那个快速打开）、
 * 向右分屏…（同一个快速打开，选中的开在右边那一栏）。交换两侧、关闭一侧在分隔线的菜单里，关闭侧边栏是侧栏自己的按钮和 Ctrl/⌘+\
 */

/** 右键在 pane 那一栏的顶栏上的菜单 */
export function barMenuEntries(pane: PaneId): MenuEntry[] {
  if (workspaceStore.get().status !== 'ready') return [];
  const split = splitStore.get();
  const tabs = tabsStore.get();
  const shown = split.other?.pane === pane ? split.other.tab : tabs.active;
  const many = split.other && !split.folded ? groupOf(split, tabs, pane).length > 1 : tabs.tabs.length > 1;
  return [
    { icon: 'restore', label: t('重新打开标签页'), disabled: !canReopen(), onSelect: () => void reopenClosedTab() },
    { icon: 'stackMinus', label: t('关闭其他标签页'), disabled: !many || !shown, onSelect: () => { if (shown) void closeOtherTabs(shown); } },
    { kind: 'sep' },
    { icon: 'tabNew', label: t('新标签页…'), onSelect: openQuickOpenInNewTab },
    { icon: 'splitRight', label: t('向右分屏…'), disabled: !navStore.get().current, onSelect: openQuickOpenToSide },
  ];
}

export function onBarBlankMenu(e: MouseEvent<HTMLElement>) {
  if (e.defaultPrevented) return;
  const target = e.target as Element;
  const bar = target.closest<HTMLElement>('.topbar');
  if (!bar || target.closest('.doc-tab, button, a, input, textarea, [contenteditable], [role="button"], .row-rename, .gallery-extension-anchor')) return;
  const named = bar.closest<HTMLElement>('.report-pane')?.dataset.pane;
  const pane = PANES.find(each => each === named) ?? splitStore.get().focus;
  const entries = barMenuEntries(pane);
  if (!entries.length) return;
  e.preventDefault();
  // 在另一栏的顶栏上：那一栏成为焦点栏，和在它上面按下一样（桌面版拖窗口的地方页面收不到按下，只有这一个事件）
  if (pane !== splitStore.get().focus && focusPane(pane)) keysTo(pane);
  openMenu(bar, entries, { ownerKey: 'topbar-blank', point: { x: e.clientX, y: e.clientY } });
}

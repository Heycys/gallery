import { closeWindow, type CloseVerdict } from './session/guard';
import { newOrAddFolder, openFolderForm } from './features/sidebar/FolderForm';
import { openUpdates } from './features/preferences/Updates';
import { workspaceStore } from './workspace/store';
import { followSideButtons, goStep, navCan, onNavChange } from './desktopNav';
import { openQuickOpen, openQuickOpenInNewTab, openQuickOpenToSide } from './features/search/SearchModal';
import { closeTab, cycleTab } from './state/navigation';
import { splitStore } from './state/split';
import { closeSide, focusSide, swapSides, unsplit } from './state/splitNav';
import { closedTabs } from './state/closedTabs';
import { canReopen, reopenClosedTab } from './state/reopenTab';
import { tabsStore } from './state/tabs';
import { miniWindow } from './windowKind';

/**
 * 桌面版的窗口里（docs/desktop.md「The page's interface」「Closing, quitting, shutting down」；计划 D3）：工作台接上外壳的两样东西，
 * 只在 window.galleryDesktop 有、里面有那个函数时接（计划 1.2：工作台可能比外壳新，也可能旧），浏览器里什么都不做：
 * - onPrepareClose：关窗口、退出、关机之前，外壳先问工作台（session/guard.ts closeWindow：请每一栏显示着的页面交出还在等的修改，最多 5 秒，照页面的回执
 *   src/shared/save-receipt.mjs 回答 { saved, kept, reason }，另带回执的 outcome，外壳不看；分屏时两栏取更坏的那个，单栏就是那一栏的 closeReport）；
 *   都写进文件了外壳直接关，没有的外壳先问读者「仍然关闭」还是「取消」；
 * - onCommand：外壳菜单的三项只在工作台听着时才亮：
 *   「新建文档」（Ctrl/⌘+N）照侧栏头部的「新建」（文档种类的菜单，没有文件夹时「添加文件夹…」），
 *   「添加文件夹…」照「添加文件夹…」的卡片（沙盒里没有文件夹，不听；小窗口里没有侧栏，也不听：windowKind.ts），
 *   「检查更新…」打开设置里那张检查更新的卡片（Updates.tsx）。
 *   菜单从侧栏头部的「新建」按钮那里打开（侧栏收着时它探出来，和点那个按钮一样）；
 *   「视图」里的「返回」「前进」（Alt+← / Alt+→，macOS ⌘[ / ⌘]）走活动标签的一步（desktopNav.ts goStep；界面上没有这两个按钮，用户 2026-12-16），能去时才听，菜单项跟着亮、灰；
 *   都只在活动标签自己走过的几步里走（TB6，state/tabHistory.ts），鼠标的后退、前进键也是（followSideButtons：在工作台和同源的框里接住，挡住 Chromium 的）。
 *   快速打开（A8，docs/folders.md「Quick open」）：「快速打开…」（Ctrl/⌘+P）一直听，打开搜索面板的「只列文件」那一种（SearchModal.tsx openQuickOpen），
 *   选中的在当前标签里打开（Mod+Enter 新标签）。
 *   窗口的标签（docs/workbench.md「Document tabs」，docs/desktop.md「The menu」）：「在新标签页中打开…」（Ctrl/⌘+T）一直听，打开同一个快速打开
 *   （openQuickOpenInNewTab），选中的开在新标签里（已经开着的换过去）；「关闭标签页」（Ctrl/⌘+W）、「下一个标签页」「上一个标签页」（Ctrl+Tab、Ctrl+Shift+Tab，
 *   Ctrl+PageDown、Ctrl+PageUp，macOS 另有 ⌘⇧]、⌘⇧[）只在开着两个以上标签时听：只有一个时三项灰着，Ctrl/⌘+W 照旧是外壳的「关闭窗口」，
 *   别的键照旧归页面（表格里 Ctrl+PageDown 翻页）。按位置换（state/navigation.ts cycleTab），关的是活动的那个（closeTab，和标签上的 × 一样）；
 *   「重新打开关闭的标签页」（Ctrl/⌘+Shift+T，reopen-tab：state/reopenTab.ts）在这个窗口关过标签、它还没又打开着时听。
 *   接连按的 Ctrl/⌘+W 等上一个关完再关下一个（关的时候活动的已经换到旁边，不然第二下会关错、来回换）。
 *   分屏（分屏 SV5，docs/workbench.md「Split view, the entries」，docs/desktop.md「The menu」）：「视图」里的「向右分屏…」（Ctrl/⌘+Shift+\，split-right）一直听，
 *   打开快速打开、选中的开在右侧（SearchModal.tsx openQuickOpenToSide）；「交换两侧」「取消分屏」「聚焦左侧」「聚焦右侧」（swap-split、close-split、focus-left、focus-right，
 *   聚焦的是 Ctrl/⌘+1、Ctrl/⌘+2）只在分屏时听，菜单项跟着亮、灰。
 */
interface Shell {
  onCommand?: (command: string, handler: () => void) => () => void;
  onPrepareClose?: (handler: (ask: { within?: number; ending?: boolean }) => Promise<CloseVerdict>) => () => void;
}

const shell = (): Shell | null => {
  const api = (window as Window & { galleryDesktop?: Shell }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};

/**
 * 菜单打开的东西从哪里出来：侧栏头部的「新建」按钮（一直在，侧栏收着时 openPopover 让侧栏探出来）；
 * 小窗口里没有侧栏（windowKind.ts）：顶栏左头的返回箭头（Topbar.tsx，侧栏按钮原来的位置）
 */
const anchor = () => document.querySelector<HTMLElement>(miniWindow() ? '#tbBack' : '#sidebar .sb-new') ?? document.body;

/** 接上外壳（App 启动时）；返回断开的函数 */
export function followDesktop(): () => void {
  const api = shell();
  if (!api) return () => {};
  const stops: (() => void)[] = [];
  const listen = (command: string, handler: () => void) => {
    if (typeof api.onCommand !== 'function') return () => {};
    try {
      return api.onCommand(command, handler);
    } catch {
      return () => {};
    }
  };
  if (typeof api.onPrepareClose === 'function') {
    try {
      // ending：系统正在结束会话（Windows 注销、关机），页面随后就没了：先存进浏览器（closeReport）；分屏时两栏都问（closeWindow）
      stops.push(api.onPrepareClose(({ within, ending } = {}) => closeWindow(typeof within === 'number' && within > 0 ? within : undefined, { ending: ending === true })));
    } catch { /* 外壳不认：照浏览器的做法（beforeunload） */ }
  }
  stops.push(listen('new-document', () => {
    // Ctrl/⌘+N can arrive with the caret in a report. Release it before opening
    // the menu so MenuList takes the keys even if the sidebar button is hidden.
    const active = document.activeElement;
    if (active instanceof HTMLIFrameElement) active.blur();
    newOrAddFolder(anchor());
  }));
  stops.push(listen('check-updates', () => openUpdates()));
  // 「添加文件夹…」：有文件夹这回事时才听（沙盒里没有）；小窗口里不听（没有侧栏，菜单项灰着）
  let stopFolder: (() => void) | null = null;
  const followFolders = () => {
    const ws = workspaceStore.get();
    const on = ws.foldersOn && !ws.sandbox && !miniWindow();
    if (on && !stopFolder) stopFolder = listen('add-folder', () => openFolderForm(anchor()));
    else if (!on && stopFolder) { stopFolder(); stopFolder = null; }
  };
  followFolders();
  const unsubscribe = workspaceStore.subscribe(followFolders);
  // 「返回」「前进」：能去那里时才听（每走一步重新看）
  let stopBack: (() => void) | null = null;
  let stopForward: (() => void) | null = null;
  const followNav = () => {
    const can = navCan();
    if (can.back && !stopBack) stopBack = listen('go-back', () => goStep(-1));
    else if (!can.back && stopBack) { stopBack(); stopBack = null; }
    if (can.forward && !stopForward) stopForward = listen('go-forward', () => goStep(1));
    else if (!can.forward && stopForward) { stopForward(); stopForward = null; }
  };
  followNav();
  const stopNav = onNavChange(followNav);
  stops.push(followSideButtons());
  // 标签：Ctrl/⌘+T 一直听；关、换只在两个以上标签时听（分屏时也听：关的是焦点栏的标签，它所在的那一栏收起，tabGuard.ts；
  // 两栏显示的是同一个标签、只有它一个时关不掉它，收起焦点栏那一侧）
  stops.push(listen('quick-open', () => openQuickOpen()));
  stops.push(listen('new-tab', () => openQuickOpenInNewTab()));
  stops.push(listen('split-right', () => openQuickOpenToSide()));
  let closing: Promise<boolean> | null = null;
  const closeActive = () => {
    const { active, tabs } = tabsStore.get();
    const split = splitStore.get();
    if (closing || !active) return;
    closing = (tabs.length < 2 && split.other ? closeSide(split.focus) : closeTab(active)).catch(() => false).finally(() => { closing = null; });
  };
  let stopTabs: (() => void)[] | null = null;
  // 分屏的四项：分屏时才听
  let stopSplit: (() => void)[] | null = null;
  const followSplit = () => {
    const on = splitStore.get().other !== null;
    if (on && !stopSplit) stopSplit = [listen('swap-split', () => { swapSides(); }), listen('close-split', () => void unsplit()), listen('focus-left', () => { focusSide('left'); }), listen('focus-right', () => { focusSide('right'); })];
    else if (!on && stopSplit) { for (const stop of stopSplit) stop(); stopSplit = null; }
  };
  followSplit();
  const followTabs = () => {
    const many = tabsStore.get().tabs.length > 1 || splitStore.get().other !== null;
    if (many && !stopTabs) stopTabs = [listen('close-tab', closeActive), listen('next-tab', () => void cycleTab(1)), listen('prev-tab', () => void cycleTab(-1))];
    else if (!many && stopTabs) { for (const stop of stopTabs) stop(); stopTabs = null; }
  };
  followTabs();
  let stopReopen: (() => void) | null = null;
  const followClosed = () => {
    const can = canReopen();
    if (can && !stopReopen) stopReopen = listen('reopen-tab', () => void reopenClosedTab());
    else if (!can && stopReopen) { stopReopen(); stopReopen = null; }
  };
  followClosed();
  const stopTabsWatch = tabsStore.subscribe(() => { followTabs(); followClosed(); });
  const stopClosedWatch = closedTabs.store.subscribe(followClosed);
  const stopSplitWatch = splitStore.subscribe(() => { followTabs(); followSplit(); });
  return () => {
    unsubscribe();
    stopNav();
    stopTabsWatch();
    stopClosedWatch();
    stopReopen?.();
    stopSplitWatch();
    for (const stop of stopTabs ?? []) stop();
    for (const stop of stopSplit ?? []) stop();
    stopBack?.();
    stopForward?.();
    stopFolder?.();
    for (const stop of stops) stop();
  };
}

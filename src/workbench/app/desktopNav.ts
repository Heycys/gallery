import { historyByTab, onTabSteps, stepTab, tabCan } from './state/navigation';

/**
 * 桌面版窗口里的返回、前进（docs/workbench.md「The title bar of the desktop app」「Each tab's way back」）：界面上没有按钮（用户 2026-12-16：
 * “去掉界面上的 ← → 按钮（底层功能全保留：快捷键 Alt+←/→ / ⌘[/]、鼠标侧键、菜单「前往 → 返回/前进」照常能用）”；原来在侧栏头部的开关后面、
 * 侧栏收起时和 macOS 上在顶栏的最左边），只有这几条路：
 * - 外壳菜单「视图」里的「返回」「前进」（Alt+← / Alt+→，macOS ⌘[ / ⌘]，desktop/main/menu.cjs）：desktop.ts 听 go-back、go-forward，能去时才听，
 *   菜单项跟着亮、灰（navCan、onNavChange），按下是活动标签的一步（goStep）；
 * - 鼠标的后退、前进键（followSideButtons）。
 * 都只在活动标签里走（TB6，docs/workbench.md「Each tab's way back」）：每个标签记着自己走过的几步（state/tabHistory.ts），
 * 一步是 state/navigation.ts stepTab，能不能去看 tabCan，换标签、标签里走一步时重新看（onTabSteps）；刚打开时两项都是灰的。
 * 没有 Navigation API 的（historyByTab 不成立：只有测试里假的桌面版可能这样）照以前：窗口历史的后退、前进，菜单的两项都亮着，history.back()/forward()。
 * 浏览器里不接这些（desktop.ts 只在桌面版接）：用浏览器自己的返回、前进。
 */
interface NavigationResultLike { committed?: Promise<unknown>; finished?: Promise<unknown> }
interface NavigationLike extends EventTarget {
  canGoBack: boolean;
  canGoForward: boolean;
  back: () => NavigationResultLike;
  forward: () => NavigationResultLike;
}
const navigationApi = (): NavigationLike | null => {
  const api = (window as Window & { navigation?: NavigationLike }).navigation;
  return api && typeof api.back === 'function' && typeof api.canGoBack === 'boolean' ? api : null;
};

/** 现在能不能返回、前进：活动标签的几步（桌面版），没有 Navigation API 时都当能 */
export function navCan(): { back: boolean; forward: boolean } {
  if (historyByTab()) return tabCan();
  const api = navigationApi();
  return api ? { back: api.canGoBack, forward: api.canGoForward } : { back: true, forward: true };
}

/** 能不能返回、前进可能变了时（标签里走一步、换标签）叫 listener；返回停止的函数 */
export function onNavChange(listener: () => void): () => void {
  if (historyByTab()) return onTabSteps(listener);
  const api = navigationApi();
  if (!api) return () => {};
  api.addEventListener('currententrychange', listener);
  window.addEventListener('popstate', listener);
  window.addEventListener('hashchange', listener);
  return () => {
    api.removeEventListener('currententrychange', listener);
    window.removeEventListener('popstate', listener);
    window.removeEventListener('hashchange', listener);
  };
}

/** 返回（-1）、前进（1）一步：外壳菜单的「返回」「前进」和鼠标的后退前进键 */
export const goStep = (step: -1 | 1) => {
  if (historyByTab()) {
    stepTab(step);
    return;
  }
  const api = navigationApi();
  try {
    if (api) {
      // 去不了（中途被别的导航换掉）时两个承诺都会拒绝：接住，不算没处理的错
      const result = step < 0 ? api.back() : api.forward();
      result?.committed?.catch(() => {});
      result?.finished?.catch(() => {});
    }
    else if (step < 0) history.back();
    else history.forward();
  } catch { /* 没有可去的地方 */ }
};

/** 鼠标的后退键是按钮 3，前进键是 4（MouseEvent.button） */
const SIDE_STEPS: Record<number, -1 | 1> = { 3: -1, 4: 1 };
/** followSideButtons 接着几次（React 的 StrictMode 在开发时接、断、再接：同一个函数登记两次也只算一次，断开时只是不再管） */
let sideFollowers = 0;
/** 松开鼠标的后退、前进键：挡住 Chromium 的，走活动标签的一步 */
function sideUp(event: MouseEvent) {
  const step = SIDE_STEPS[event.button];
  if (!step || sideFollowers <= 0 || !historyByTab()) return;
  event.preventDefault();
  goStep(step);
}
/** 接上一个 window（工作台的，或同源的框的）；别的源的框读它会抛，接不上 */
function hookSide(win: Window | null | undefined) {
  try { win?.addEventListener('mouseup', sideUp, true); } catch { /* 别的源的框 */ }
}
/** 一个框载入了（load 不冒泡，但在捕获阶段经过工作台的 document）：接上它 */
function sideFrameLoaded(event: Event) {
  if (event.target instanceof HTMLIFrameElement) hookSide(event.target.contentWindow);
}

/**
 * 鼠标的后退、前进键（桌面版，返回、前进按标签记时：historyByTab）：在工作台和它同源的框（文档、文本、表格的页面）里松开时接住，
 * preventDefault 挡住 Chromium 自己走窗口的历史，走活动标签的一步（goStep）。框是在它载入时接上的；
 * 别的源的框接不住，那里 Chromium 照旧走，navigation.ts 翻译成活动标签的一步。返回断开的函数
 */
export function followSideButtons(): () => void {
  if (!historyByTab()) return () => {};
  sideFollowers += 1;
  hookSide(window);
  for (const frame of document.querySelectorAll('iframe')) hookSide(frame.contentWindow);
  document.addEventListener('load', sideFrameLoaded, true);
  return () => {
    sideFollowers -= 1;
    if (sideFollowers > 0) return;
    document.removeEventListener('load', sideFrameLoaded, true);
    window.removeEventListener('mouseup', sideUp, true);
  };
}

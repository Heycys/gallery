import { painted, watchDrawn } from '../features/report/ReportView';
import { miniWindow, stopWaiting, waitingWindow } from '../windowKind';
import { workspaceStore } from '../workspace/store';
import { navStore } from './navigation';

/**
 * 备好的小窗口（0.5.4，docs/desktop.md「The small window kept ready」，docs/workbench.md「The small window」）：设置是「在独立小窗口打开」时，
 * 外壳在后台备着一个看不见的小窗口，工作台载入好、什么都不打开（navigation.ts ensureCurrent：小窗口的地址里没有文档时不打开首页的自定义页）。
 * 系统交来文件时外壳把地址给它（tabSession.ts onOpenAddress），文档画出来才显示这个窗口。这里只把两件事告诉外壳（galleryDesktop.windowShows）：
 * - nothing：工作台准备好了（列表读到），空着，听着地址；重新载入以后（别的窗口换了语言）照样再说一次；
 * - document：这个窗口第一次打开的东西画出来了：文档等它的首帧（ReportView.tsx watchDrawn），图片、PDF 的文件页和找不到时的说明等两帧。
 * 为正在拖出来的标签备着的主窗口（docs/desktop.md「The main window made ready for a tab」，windowKind.ts waitingWindow）也说 nothing：外壳松手时就显示它，
 * 不等 document；打开了什么就把地址上的 ?waiting= 去掉，从此是一个普通的主窗口。
 * 别的主窗口、浏览器、没有 windowShows 的外壳（比工作台旧的桌面版）里什么都不做
 */
export function startSpareWindow() {
  if (!miniWindow() && !waitingWindow()) return;
  const api = (window as Window & { galleryDesktop?: { windowShows?: (what: 'nothing' | 'document') => void } }).galleryDesktop;
  if (typeof api?.windowShows !== 'function') return;
  const say = (what: 'nothing' | 'document') => { try { api.windowShows!(what); } catch { /* 外壳不认：照旧 */ } };

  const stopNav = navStore.subscribe(() => {
    const { current } = navStore.get();
    if (!current) return;
    stopNav();
    if (miniWindow()) whenDrawn(() => say('document'));
    else stopWaiting();
  });
  const ready = () => {
    if (workspaceStore.get().status !== 'ready') return false;
    if ((!location.hash || waitingWindow()) && !navStore.get().current) say('nothing');
    return true;
  };
  if (ready()) return;
  const stopWorkspace = workspaceStore.subscribe(() => { if (ready()) stopWorkspace(); });
}

/** 报告区第一次画出东西以后叫 go：有文档的 iframe 时等它的首帧画好；没有的（文件页、说明）等工作台自己的两帧 */
export function whenDrawn(go: () => void) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const frame = document.querySelector<HTMLIFrameElement>('.report-panes iframe.report-frame:not([data-warm])');
    if (!frame) return go();
    watchDrawn(frame, () => void painted(frame).then(go));
  }));
}

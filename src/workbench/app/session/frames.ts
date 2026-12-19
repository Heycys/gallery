import { focusedPane, type PaneId } from './panes';

/**
 * 找一栏显示着的页面的框（分屏 SV2，docs/workbench.md「One session for each pane」）：每栏的报告区是 .report-view[data-pane="<槽>"]，
 * 显示着的页面是它下面不在后台载入（data-pending）、不是热页（data-warm）的那个 iframe.report-frame。
 * 工作台里要读、要聚焦显示着的页面的地方都经这里（不再 querySelector 文档里第一个框：分屏时那是 DOM 里排第一的那一栏，不管焦点在哪）
 */

const SHOWN = 'iframe.report-frame:not([data-pending]):not([data-warm])';
const isPane = (id: unknown): id is PaneId => id === 'a' || id === 'b';

/** 那一栏（不给就是焦点栏）显示着的页面的框；没有时 null */
export function paneFrame(pane: PaneId = focusedPane()): HTMLIFrameElement | null {
  return document.querySelector<HTMLIFrameElement>(`.report-view[data-pane="${pane}"] > ${SHOWN}`);
}

/** 这个框是哪一栏显示着的页面的；不是显示着的页面（后台载入的、热页、别的框）时 null */
export function paneOfFrame(frame: EventTarget | null | undefined): PaneId | null {
  if (!(frame instanceof HTMLIFrameElement) || !frame.matches(SHOWN)) return null;
  const view = frame.parentElement;
  const id = view?.classList.contains('report-view') ? view.dataset.pane : undefined;
  return isPane(id) ? id : null;
}

/** 键盘的焦点空着（在空白处、侧栏和顶栏的按钮上，或在报告区）：可以给报告区的页面，不从对话框、菜单、输入框里抢走（ReportView focusBack、splitNav keysTo） */
export function focusFree() {
  const held = document.activeElement;
  if (!held || held === document.body || held.localName === 'iframe') return true;
  if (held.closest('dialog, [role="dialog"], [aria-modal="true"], [role="menu"]')) return false;
  return !held.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
}

/** 窗口里这一点落在哪一栏的报告区；不在报告区里时 null */
export function paneAtPoint(x: number, y: number): PaneId | null {
  const id = document.elementFromPoint(x, y)?.closest<HTMLElement>('.report-view[data-pane]')?.dataset.pane;
  return isPane(id) ? id : null;
}

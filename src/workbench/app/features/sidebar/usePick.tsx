import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { useStore } from '../../lib/store';
import { IS_MAC } from '../../lib/util';
import { coveredIn, moveFocus, pickAll, pickingIn, pickRange, selectionStore, togglePick, trashPicked } from '../../state/selection';
import { secondClick } from './RenameInput';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 本地文件夹那一栏里一行的多选（docs/workbench.md「Choosing several」，状态在 state/selection.ts）：SidebarFolder.tsx 的文件夹、文档那一行，
 * SidebarAllFiles.tsx 的文件夹、文件那一行都用它。column 是那一栏（文件夹 id），pick 是这一行的 key（doc:<文件 id>、dir:<路径>、file:<路径>），
 * path 是它在这一栏里的路径；不能选的行（单独打开的文件那一节的）pick 给 null，什么都不变。
 * - 不在多选里：单击、Ctrl/⌘+点击、中键、双击、拖动都和原来一样；Shift+点击、Shift+↑↓、Ctrl/⌘+A 进多选（click、key 答“这一下我接了”）；
 * - 在多选里：单击整行、Ctrl/⌘+点击是选上或取消（不打开、不展开，桌面版也不开新标签），双击的第二下不再算一次、也不改名；Shift+点击从起点连选；
 *   点展开箭头只展开（它自己的按钮）；中键照旧开新标签；空格选上或取消；↑ ↓ 挪焦点，按着 Shift 一路选上；Delete、Backspace（Mac 上 ⌘⌫）只在
 *   焦点是一行选中的行时，交给 trashPicked；随选中的文件夹一起的行（covered）点了不另选。
 * - 样子：行上 picked（选中，淡蓝底）、covered（随文件夹一起，浅一档的蓝底）、pickable（在多选里）；图标那一格换成 PickCell（选择框）。
 */
export function usePick(column: string | null, pick: string | null, path: string) {
  const picking = useStore(selectionStore, s => column !== null && pick !== null && pickingIn(column, s));
  const picked = useStore(selectionStore, s => column !== null && pick !== null && pickingIn(column, s) && s.set.has(pick));
  const covered = useStore(selectionStore, s => (column !== null && pick !== null ? coveredIn(column, path, s) : null));
  const on = column !== null && pick !== null;

  /** 一次单击：多选接了答 true（那一行就别再打开、展开） */
  const click = (e: MouseEvent<HTMLElement>): boolean => {
    if (!on) return false;
    if (e.shiftKey) { if (!secondClick(e)) pickRange(e.currentTarget); return true; }
    if (!pickingIn(column)) return false;
    if (!secondClick(e) && !coveredIn(column, path)) togglePick(e.currentTarget);
    return true;
  };

  /** 焦点在这一行本身上时的一个键：多选接了答 true */
  const key = (e: KeyboardEvent<HTMLElement>): boolean => {
    if (!on || e.target !== e.currentTarget) return false;
    const row = e.currentTarget;
    const mod = e.ctrlKey || e.metaKey;
    const inMode = pickingIn(column);
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); pickAll(row); return true; }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !mod && !e.altKey && (inMode || e.shiftKey)) {
      e.preventDefault();
      moveFocus(row, e.key === 'ArrowDown' ? 1 : -1, e.shiftKey);
      return true;
    }
    if (!inMode) return false;
    if (e.key === ' ' && !mod && !e.altKey) { e.preventDefault(); if (!coveredIn(column, path)) togglePick(row); return true; }
    const trashKey = e.key === 'Delete' || (e.key === 'Backspace' && (IS_MAC ? e.metaKey : !mod));
    if (trashKey && selectionStore.get().set.has(pick)) { e.preventDefault(); trashPicked(); return true; }
    return false;
  };

  return {
    picking, picked, covered,
    /** 行的 class（cls 里接着写） */
    className: [picking && 'pickable', picked && 'picked', covered !== null && 'covered'].filter(Boolean).join(' ') || undefined,
    // The checkbox owns the state. Announce it on the focused group as well.
    attrs: { 'data-pick': pick ?? undefined, ...(picking && {
      'aria-description': covered !== null ? t('随「{0}」一起', covered.slice(covered.lastIndexOf('/') + 1))
        : picked ? t('已选择，按空格键取消选择。') : t('未选择，按空格键选择。'),
    }) },
    click, key,
  };
}

/**
 * 在多选里图标那一格（22×22，不挪位置：用户 2026-11-13 否过给行首腾地方）：Gallery 自己画的选择框（role="checkbox"，不用原生 input），14px 的圆角方框。
 * 选中是 --blue 底、白勾；没选中是一圈细线框（指针在这一行上时深一点）；随选中的文件夹一起的是一个灰勾（covered：那个文件夹的名字）。
 * 点它和点这一行一样（事件冒到行上），自己不接
 */
export function PickCell({ picked, covered, children }: { picked: boolean; covered: string | null; children: ReactNode }) {
  const folder = covered === null ? '' : covered.slice(covered.lastIndexOf('/') + 1);
  return (
    <span className="row-icon row-check" role="checkbox" aria-checked={picked || covered !== null} aria-disabled={covered !== null || undefined}
      aria-label={covered !== null ? t('随「{0}」一起', folder) : t('选择')} data-tip={covered !== null ? t('随「{0}」一起', folder) : undefined}>
      {children}
      <span className="row-box" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m3.25 8.4 3.2 3.2 6.3-7.2" /></svg></span>
    </span>
  );
}

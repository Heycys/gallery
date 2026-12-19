import { createContext, useContext } from 'react';
import { useStore, type Store } from '../../lib/store';
import { paneStore, sessionStore, type SessionState } from '../../session/panes';
import { splitStore, type PaneId, type SplitState } from '../../state/split';

/**
 * 每栏一条顶栏（用户 2026-12-18 第 88 条：“左右分屏的时候就是把顶栏也左右分屏了，也就是两个独立的顶栏”；docs/workbench.md「Split view, the top bars」）。
 * 顶栏画在它那一栏里（ReportView.tsx PaneView 的第一个孩子），读的是那一栏的：显示着的目标、那一栏的会话（session/panes.ts paneStore）、那一栏的标签（state/split.ts groupOf）。
 * 不在哪一栏里的顶栏（还没读到文档、没有文档时 ReportView 自己画的那一条）是焦点栏的，和分屏之前一样。
 * 按下顶栏、键盘操作顶栏就切换到那一栏（ReportView.tsx ReportPanes 在捕获阶段处理，弹窗关闭归还焦点时不切换），所以顶栏上的按钮、菜单作用时那一栏已经是焦点栏，
 * 命令（sessionStore 的 command）照旧发给焦点栏：键盘、命令给哪一栏照分屏原来的规则。
 */
export const BarPane = createContext<PaneId | null>(null);

/** 这一条顶栏是哪一栏的（不在哪一栏里时 null：焦点栏的） */
export const useBarPaneId = () => useContext(BarPane);

/** 这一条顶栏那一栏的会话（不在哪一栏里时是焦点栏的门面 sessionStore） */
export function useBarSessionStore(): Store<SessionState> {
  const pane = useContext(BarPane);
  return pane ? paneStore(pane) : sessionStore;
}

/** 这一条顶栏的那一栏现在是不是焦点栏（不在哪一栏里时总是） */
export function useBarFocused(): boolean {
  const pane = useContext(BarPane);
  return useStore(splitStore, state => pane === null || state.focus === pane);
}

/**
 * 这一栏的顶栏在哪：start 是最左边看得见的那一条（侧栏收起时的展开按钮在它最左边，macOS 的红绿灯让在它左边），end 是最右边看得见的那一条
 * （Windows 的窗口按钮让在它右边）。单栏、折叠成一栏时看得见的只有焦点栏那一条，它两头都是；两栏并排时左栏的是 start，右栏的是 end；
 * 折叠时藏着的那一栏的哪头都不是。pane null（不在哪一栏里的那一条）两头都是
 */
export function barPlace(state: SplitState, pane: PaneId | null): { start: boolean; end: boolean } {
  if (pane === null || !state.other) return { start: true, end: true };
  if (state.folded) return pane === state.focus ? { start: true, end: true } : { start: false, end: false };
  return pane === state.left ? { start: true, end: false } : { start: false, end: true };
}

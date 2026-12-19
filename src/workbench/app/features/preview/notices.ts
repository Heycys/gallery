import { useEffect, useRef } from 'react';
import { standToast, toast } from '../../components/Toast';

/**
 * 文件视图的一行提示（用户 2026-12-16：“文件已更新 · 刷新，这种一行的提示不应该放在底部吗，和其他的提示对齐”）：都在工作台的提示条上（components/Toast.tsx），
 * 和别的提示同一个位置、同一个样子；分屏时在这一栏的下方正中（pane：视图所在的 .report-pane）。
 * - useStandingNotice：条件成立、这一栏看得见（active）时站着（不计时），条件没了、看不见了、视图卸下时收起；按钮按了照它做（PDF 的「刷新」、音视频的「重新载入」）。
 * - noticeOnce：只说一次、几秒后收起的（PDF 改用浏览器自带的阅读器、PDF 没有文字层）。
 */

/** 节点所在的那一栏（.report-pane[data-pane]）；不在栏里时不给（提示条在窗口正中） */
export const paneOf = (node: Element | null | undefined) => node?.closest<HTMLElement>('.report-pane[data-pane]')?.dataset.pane;

export function useStandingNotice(on: boolean, message: string, { action, onAction, tone, where }: { action?: string; onAction?: () => void; tone?: 'error'; where: () => Element | null | undefined }) {
  const latest = useRef({ onAction, where });
  latest.current = { onAction, where };
  const acts = Boolean(action && onAction);
  useEffect(() => {
    if (!on) return undefined;
    return standToast(message, { tone, pane: paneOf(latest.current.where()), ...(acts ? { action, onAction: () => latest.current.onAction?.() } : {}) });
  }, [on, message, action, acts, tone]);
}

/** 说一次（几秒后收起，和别的说明一样）：分屏时在这一栏下面 */
export function noticeOnce(message: string, where: Element | null | undefined, duration = 5000) {
  toast(message, { duration, pane: paneOf(where) });
}

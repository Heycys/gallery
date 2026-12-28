import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createStore, useStore } from '../lib/store';
import { cls } from '../lib/util';
import { t } from '../../../shared/i18n/index.mjs';
import { preference } from '../../../shared/preferences.mjs';
import { splitStore } from '../state/split';

/**
 * 提示都在窗口底部居中（用户 2026-12-13：“我们应该都是在底部中间通知的”：侧栏发起的那些原来放在左下角，不再有）；
 * detail：主句下面一行小字（3p：删除以后受影响的引用，「有 2 篇文档链接到它」）
 */
interface ToastState { id: number; message: string; detail?: string; action?: string; onAction?: () => void; duration?: number; tone?: 'info' | 'error' | 'update'; pane?: string; visible: boolean }

const toastStore = createStore<ToastState>({ id: 0, message: '', visible: false });
/**
 * 页面底部的面板占到离工作台窗口底多高（px）：提示条站在它上面 8px，工作台自己的提示也一样；和提示分开存，变了不重新计时。
 * 按栏存（分屏 SV3：报告区每栏一个页面，ReportView.tsx 每栏说自己的）：带 pane 的提示条看那一栏的，别的看焦点栏的（单栏时就是唯一那一栏）
 */
const roomStore = createStore<Readonly<Record<string, number>>>({});
/** 窗口右边让出去的宽（px）：报告页里多维表格的记录详情在侧边开着时是它的宽（features/report/band.ts），提示条在剩下的宽里居中，不盖在详情上 */
const asideStore = createStore<number>(0);
const ABOVE = 8;

/**
 * 底部提示条；可带一个动作按钮（如“撤销”），可指定显示多久、是不是出错。服务器给的中文说明也按界面语言查一遍（已经是界面语言的不变）。
 * 返回这一条的编号（没显示时 0）：hideToast(编号) 只收起它自己，toastShown(编号) 问它还在不在
 */
export function toast(message: string, { routine = false, ...opts }: { detail?: string; action?: string; onAction?: () => void; duration?: number; tone?: 'info' | 'error' | 'update'; routine?: boolean; pane?: string } = {}) {
  if (routine && !opts.action && opts.tone !== 'error' && opts.tone !== 'update' && preference('quietNotices')) return 0; // 减少通知：日常操作（看得到结果的）不说，和报告页一样（editor/page/quiet.mjs）
  // pane：哪一栏说的（分屏时提示条放在那一栏的下方正中；单栏、折叠时照旧在窗口正中）
  toastStore.set(s => ({ id: s.id + 1, message: t(message), detail: undefined, action: undefined, onAction: undefined, duration: undefined, tone: undefined, pane: undefined, ...opts, visible: true }));
  return toastStore.get().id;
}

/**
 * 站着的一条（文件视图的「文件已更新 · 刷新」「新版本读不出来，仍显示上一版」：用户 2026-12-16：“这种一行的提示不应该放在底部吗，和其他的提示对齐”）：
 * 就是上面这个提示条，同一个位置、同一个样子，只是不计时。被别的提示换掉时，等那一条收起再出来；按了它的按钮就收起、不再出来。
 * 返回收起它的函数：条件没了、这一栏看不见了、视图卸下时调（features/preview/notices.ts）
 */
export function standToast(message: string, { onAction, ...opts }: { action?: string; onAction?: () => void; tone?: 'info' | 'error' | 'update'; pane?: string } = {}) {
  let id = 0;
  let over = false;
  const show = () => {
    id = toast(message, { ...opts, duration: Infinity, ...(onAction ? { onAction: () => { stop(); onAction(); } } : {}) });
  };
  const unsubscribe = toastStore.subscribe(() => {
    const s = toastStore.get();
    if (!over && !s.visible && s.id !== id) show(); // 换掉它的那一条收起了
  });
  const stop = () => {
    if (over) return;
    over = true;
    unsubscribe();
    hideToast(id);
  };
  show();
  return stop;
}

/** 编号为 id 的那一条还显示着（没有被别的提示换掉、没有收起） */
export const toastShown = (id: number) => { const s = toastStore.get(); return id > 0 && s.visible && s.id === id; };

/** 显示着的那一条还是 id 时，换掉它的文字，不重新计时 */
export function renameToast(id: number, message: string) {
  toastStore.set(s => (s.id === id && s.visible && s.message !== message ? { ...s, message } : s));
}

/** 显示着的那一条还是 id 时，给它换上下面那行小字，再显示 duration 毫秒（后来才查到的：workspace/batch.ts 删除以后受影响的引用） */
export function detailToast(id: number, detail: string | undefined, duration: number) {
  toastStore.set(s => (s.id === id && s.visible ? { ...s, detail, duration } : s));
}

/** 那一栏（不给是 a：单栏）的页面底部的面板占到离窗口底多高（没有为 0） */
export function setToastRoom(room: number, pane = 'a') {
  roomStore.set(rooms => ((rooms[pane] ?? 0) === room ? rooms : { ...rooms, [pane]: room }));
}

/** 窗口右边让出去的宽（没有为 0） */
export function setToastAside(aside: number) {
  if (asideStore.get() !== aside) asideStore.set(aside);
}

/** 收起提示条；给了编号时只收起那一条（已经换成别的提示时不动） */
export function hideToast(id?: number) {
  toastStore.set(s => (id !== undefined && s.id !== id ? s : { ...s, visible: false }));
}

export function ToastHost() {
  const t = useStore(toastStore);
  const focus = useStore(splitStore, s => s.focus);
  const room = useStore(roomStore, rooms => rooms[t.pane ?? focus] ?? 0);
  const aside = useStore(asideStore);
  const node = useRef<HTMLDivElement>(null);
  // 分屏、两栏都显示着时，带 pane 的提示条在那一栏的下方正中（左右从那一栏量，窗口大小变了重新量）；单栏、折叠、没有 pane 时照旧在窗口正中
  const split = useStore(splitStore, s => Boolean(s.other) && !s.folded);
  const [box, setBox] = useState<{ left: number; right: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const pane = split ? t.pane : undefined;
    if (!pane) { setBox(null); return; }
    const measure = () => {
      const rect = document.querySelector(`.report-pane[data-pane="${pane}"]`)?.getBoundingClientRect();
      setBox(rect && rect.width ? { left: Math.round(rect.left), right: Math.round(window.innerWidth - rect.right), width: rect.width } : null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [split, t.pane, t.id]);
  // 站在面板上面时最高到哪：提示条的顶不高过顶栏底下 8px（窗口矮、页面底部的面板叠得高时，比如 JSON 页树和文本的两张卡片，
  // 提示条不出窗口顶、不盖顶栏：MF-7 第二次复核 #5）；窗口大小变了重新量
  const [most, setMost] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!room) return;
    const measure = () => {
      const height = node.current?.offsetHeight ?? 0;
      // 顶栏（分屏时每栏一条、一样高：看得见的哪一条都行；折叠时藏着的那一条不显示，跳过）
      const top = [...document.querySelectorAll('.topbar')].find(bar => bar.getClientRects().length)?.getBoundingClientRect().bottom ?? 0;
      setMost(Math.max(ABOVE, Math.floor(window.innerHeight - height - top - ABOVE)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [room, t.id, t.message, t.detail]);
  const bottom = room ? Math.min(room + ABOVE, most ?? Infinity) : 0;
  useEffect(() => {
    if (!t.visible || t.duration === Infinity) return; // 站着的（standToast）不计时
    const button = node.current?.querySelector('button');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (button?.matches(':focus, :hover')) return;
      timer = setTimeout(() => hideToast(t.id), t.duration ?? (t.action ? 5000 : 2200));
    };
    // Keep an action like Undo available while a reader is reaching for it, with either mouse or keyboard.
    schedule();
    const events = ['focus', 'blur', 'pointerenter', 'pointerleave'];
    for (const event of events) button?.addEventListener(event, schedule);
    return () => {
      clearTimeout(timer);
      for (const event of events) button?.removeEventListener(event, schedule);
    };
  }, [t.id, t.visible, t.action, t.duration]);

  return (
    <div ref={node} className={cls('toast', t.visible && 'show', t.tone === 'error' && 'error', t.tone === 'update' && 'update')} role="status" data-standing={t.duration === Infinity ? '' : undefined} style={room || aside || box ? { ...(room ? { bottom } : {}), ...(box ? { left: box.left, right: box.right, maxWidth: `min(640px, ${Math.max(0, Math.floor(box.width - 32))}px)` } : aside ? { right: aside } : {}) } : undefined}>
      {t.detail ? <span className="toast-text">{t.message}<small className="toast-detail">{t.detail}</small></span> : <span>{t.message}</span>}
      {/* 收起后（淡出时、之后）按钮还在，但 Tab 走不到、读屏不读、回车也按不到它（inert）：只有显示着的提示条的按钮能按 */}
      {t.action && (
        <button inert={!t.visible} onClick={() => { toastStore.set(s => ({ ...s, visible: false })); t.onAction?.(); }}>{t.action}</button>
      )}
    </div>
  );
}

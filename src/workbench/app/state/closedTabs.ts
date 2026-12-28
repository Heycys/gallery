import type { Store } from '../lib/store';
import type { HistoryEntry } from './tabHistory';
import { identityOf, type TabTarget, type TabView } from './tabs';

/**
 * 这个窗口最近关掉的标签（0.5.5，用户：「重新打开关闭的标签页」；docs/workbench.md「Closed tabs opened again」）的内核：从新到旧，一次打开一个
 * （state/reopenTab.ts）。只记读者关掉的（navigation.ts closeTab：×、中键、Ctrl/⌘+W、关闭其他标签页），移到另一个窗口的不算关掉。
 * 同一个文件只留最后关的那一次；最多 MOST_CLOSED 个。
 * 纯模块：不碰界面、地址栏，单元测试 tests/unit/closed-tabs.mjs。只在内存里，和每个标签的返回、前进一样（tabHistory.ts）：
 * 页面重新载入以后从头记起；每个窗口各记各的
 */

export interface ClosedTab {
  readonly target: TabTarget;
  /** 关的时候知道的标题，不知道时 '' */
  readonly title: string;
  /** 关的时候读者在它的哪里，不知道时 null */
  readonly view: TabView | null;
  /** 它在窗口的标签里排第几 */
  readonly at: number;
  /** 分屏时它在哪一侧的标签条上；单栏时 null */
  readonly side: 'left' | 'right' | null;
  /** 它自己的返回、前进（桌面版，tabHistory.ts list），没有时 null */
  readonly steps: { readonly list: readonly HistoryEntry[]; readonly at: number } | null;
}

/** 最多记几个（Chrome 也是 25 个） */
export const MOST_CLOSED = 25;

/** 一个窗口关掉的标签：工作台用下面的 closedTabs；单元测试各建各的 */
export function createClosedTabs() {
  let list: readonly ClosedTab[] = []; // 从旧到新
  const listeners = new Set<() => void>();
  const store: Store<readonly ClosedTab[]> = {
    get: () => list,
    set(next) {
      const value = typeof next === 'function' ? next(list) : next;
      if (value === list) return;
      list = value;
      listeners.forEach(fn => fn());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };

  /** 刚关掉一个 */
  function put(tab: ClosedTab) {
    const id = identityOf(tab.target);
    store.set([...list.filter(each => identityOf(each.target) !== id), tab].slice(-MOST_CLOSED));
  }

  /** 最近关掉的、不是已经又打开着的（isOpen）那一个，从记录里拿出来；比它新的都打开着，一起拿掉。没有时 null */
  function take(isOpen: (target: TabTarget) => boolean): ClosedTab | null {
    let at = list.length - 1;
    while (at >= 0 && isOpen(list[at].target)) at -= 1;
    const found = list[at] ?? null;
    if (list.length) store.set(list.slice(0, Math.max(0, at)));
    return found;
  }

  /** 有没有能重新打开的 */
  const any = (isOpen: (target: TabTarget) => boolean) => list.some(tab => !isOpen(tab.target));

  return { store, put, take, any };
}

/** 这个工作台窗口的（navigation.ts closeTab 记，reopenTab.ts 取） */
export const closedTabs = createClosedTabs();

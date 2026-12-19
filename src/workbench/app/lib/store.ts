import { useSyncExternalStore } from 'react';

/**
 * 极简 store：读、写、订阅。
 * 状态按不可变方式更新，组件用 useStore 订阅；selector 必须返回稳定值（原始值或已有对象引用）。
 */
export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next) {
      const value = typeof next === 'function' ? (next as (prev: T) => T)(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach(fn => fn());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/**
 * 订阅几个 store、要把它们放在一起看的：返回的函数排一次 fn，在这一轮同步的写都写完以后跑（微任务里；接连排几次只跑一次）。
 * 订阅者是同步跑的，一个动作先写一个 store 再写另一个时，中间那一刻看到的是写到一半的样子（分屏换焦点 state/splitNav.ts focusPane
 * 先写 splitStore 再写 navStore：那一刻两个槽显示的是同一个目标）
 */
export function settled(fn: () => void): () => void {
  let queued = false;
  return () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      fn();
    });
  };
}

export function useStore<T>(store: Store<T>): T;
export function useStore<T, S>(store: Store<T>, selector: (state: T) => S): S;
export function useStore<T, S>(store: Store<T>, selector?: (state: T) => S) {
  const pick = selector ?? ((s: T) => s as unknown as S);
  return useSyncExternalStore(store.subscribe, () => pick(store.get()));
}

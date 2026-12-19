import type { Store } from '../lib/store';
import type { TabTarget } from './tabs';

/**
 * 每个标签自己的返回、前进（TB6，docs/workbench.md「Each tab's way back」）的内核：标签 id → 它走过的几步和现在在哪一步。
 * 桌面版的窗口里（state/navigation.ts historyByTab）它是返回、前进的依据：标签里的导航照旧加一步（push），换标签不加，只把窗口的地址换成那个标签现在的那一步；
 * 标题栏的两个按钮、菜单的「返回」「前进」、鼠标的后退、前进键都只在活动标签的这几步里走，不会走进别的标签走过的地方。
 * 一步就是浏览器版写进窗口历史的那一条：state（{ slug, face?, block?, view? }、{ page }、{ extension }、{ file }，地址栏里打开、还没认出来的地址 null）、
 * 地址（url，# 起），和它显示的是什么（target：开在别的标签里时换到那里；没认出来的 null）。
 * 纯模块：不碰界面、地址栏、窗口历史，也不 import 工作台别的模块（只用 tabs.ts 的类型），单元测试 tests/unit/tab-history.mjs 直接 import 它。
 * 只在内存里：页面重新载入以后从窗口历史里补（navigation.ts seedHistory），跨重启不留。
 */

export interface HistoryEntry {
  /** 这一步的 history state，和浏览器版窗口历史的那一条一样；没认出来的地址 null（打开时和地址栏里打开的一样，从开头开始） */
  readonly state: Readonly<Record<string, unknown>> | null;
  /** 这一步的地址：# 起，和窗口地址栏里的一样 */
  readonly url: string;
  /** 它显示的是什么（种类、键、视图）；没认出来的 null */
  readonly target: TabTarget | null;
}

/** 一个标签最多记几步（Chromium 的窗口历史也是 50 条）：再多从最早的丢 */
export const MOST_STEPS = 50;

interface Steps { readonly list: readonly HistoryEntry[]; readonly at: number }

/** 一步的拷贝：state 浅拷贝一层，target 只留 kind、slug、face */
function copyEntry(entry: HistoryEntry): HistoryEntry {
  const target = entry.target ? { kind: entry.target.kind, slug: entry.target.slug, ...(entry.target.face ? { face: entry.target.face } : {}) } : null;
  return { state: entry.state ? { ...entry.state } : null, url: entry.url, target };
}

/** 一个窗口的各标签的返回、前进：工作台用下面的 tabHistory；单元测试各建各的 */
export function createTabHistory() {
  const steps = new Map<string, Steps>();
  let version = 0;
  const listeners = new Set<() => void>();
  /** 哪个标签的几步变了就加一（标题栏的按钮、菜单跟着看能不能走） */
  const store: Store<number> = {
    get: () => version,
    set(next) {
      const value = typeof next === 'function' ? next(version) : next;
      if (value === version) return;
      version = value;
      listeners.forEach(fn => fn());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  const changed = () => store.set(version + 1);
  /** 换成这几步，最多 MOST_STEPS 步（从最早的丢，at 跟着挪） */
  const put = (tab: string, list: HistoryEntry[], at: number) => {
    const drop = Math.max(0, list.length - MOST_STEPS);
    steps.set(tab, { list: list.slice(drop), at: Math.max(0, at - drop) });
    changed();
  };

  /** tab 现在在的那一步（一份拷贝），没有时 null */
  function current(tab: string): HistoryEntry | null {
    const own = steps.get(tab);
    const entry = own?.list[own.at];
    return entry ? copyEntry(entry) : null;
  }

  /** tab 里往后（1）或往前（-1）一步是什么（一份拷贝，不走过去），没有时 null */
  function peek(tab: string, step: number): HistoryEntry | null {
    const own = steps.get(tab);
    const entry = own && Number.isInteger(step) && step !== 0 ? own.list[own.at + step] : undefined;
    return entry ? copyEntry(entry) : null;
  }

  /** tab 能不能返回、前进 */
  function can(tab: string | null | undefined) {
    const own = tab ? steps.get(tab) : undefined;
    return { back: Boolean(own && own.at > 0), forward: Boolean(own && own.at < own.list.length - 1) };
  }

  /** tab 里加一步：它之后的（前进能去的）不要了，现在在新加的这一步 */
  function push(tab: string, entry: HistoryEntry) {
    const own = steps.get(tab);
    const list = own ? own.list.slice(0, own.at + 1) : [];
    put(tab, [...list, copyEntry(entry)], list.length);
  }

  /** 换掉 tab 现在的那一步；还没有一步时加一步 */
  function replace(tab: string, entry: HistoryEntry) {
    const own = steps.get(tab);
    if (!own) return push(tab, entry);
    put(tab, own.list.map((item, at) => (at === own.at ? copyEntry(entry) : item)), own.at);
  }

  /** 改 tab 现在那一步的 state（离开时记下读者在哪里）；还没有一步时什么也不做 */
  function update(tab: string, change: (state: Readonly<Record<string, unknown>> | null) => Record<string, unknown> | null) {
    const own = steps.get(tab);
    const entry = own?.list[own.at];
    if (!own || !entry) return;
    replace(tab, { ...entry, state: change(entry.state) });
  }

  /** tab 走一步（-1 返回、1 前进）：走到的那一步，没有可去的时候不动、回 null */
  function move(tab: string, step: number): HistoryEntry | null {
    const own = steps.get(tab);
    const next = peek(tab, step);
    if (!own || !next) return null;
    put(tab, [...own.list], own.at + step);
    return next;
  }

  /** tab 的几步一次换成这些（页面重新载入以后从窗口历史补），现在在 at */
  function seed(tab: string, list: readonly HistoryEntry[], at: number) {
    if (!list.length) return;
    put(tab, list.map(copyEntry), Math.min(Math.max(0, Math.trunc(at)), list.length - 1));
  }

  /** 只留这些标签的（关掉的标签、恢复时另发 id 的，丢掉它们的几步） */
  function keep(ids: Iterable<string>) {
    const alive = new Set(ids);
    let gone = false;
    for (const tab of [...steps.keys()]) if (!alive.has(tab)) { steps.delete(tab); gone = true; }
    if (gone) changed();
  }

  /** tab 记着的几步和现在在哪（单元测试、排查用） */
  function list(tab: string): { list: HistoryEntry[]; at: number } | null {
    const own = steps.get(tab);
    return own ? { list: own.list.map(copyEntry), at: own.at } : null;
  }

  /** 有没有哪个标签记着几步 */
  const any = () => steps.size > 0;

  return { store, current, peek, can, push, replace, update, move, seed, keep, list, any };
}

export type TabHistory = ReturnType<typeof createTabHistory>;

/** 这个工作台窗口的（navigation.ts 改它，标题栏的返回、前进和菜单读它） */
export const tabHistory = createTabHistory();

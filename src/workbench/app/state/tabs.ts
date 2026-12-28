import { fileOfEntry } from '../../../shared/project-id.mjs';
import type { SaveOutcome } from '../../../shared/save-receipt.mjs';
import type { Store } from '../lib/store';

/**
 * 窗口里的文档标签（docs/workbench.md「Document tabs」）的内核：一个窗口的标签列表和活动的那一个。
 * - 打开意图：replace 在活动标签里换（侧栏单击、链接、后退前进，和以前一样），new 开一个新标签（放在活动标签右边），activate 只换到已经开着的。
 * - 去重按文件 id，不按整条键：文件夹里的文档的键 ~fp-<文件夹 id>/<文件 id> 的前半段在跨文件夹移动以后会变（docs/folders.md moveAcross），
 *   单独打开的文件是 ~fp-<文件 id>/<文件 id>，都是同一个文件。已经开着的不另开：换到它那里，它的键换成新的。
 * - 关掉活动标签，换到它右边的，没有右边的换左边的；按位置循环（Ctrl+Tab 按位置，不按最近用过的）；标签条上拖动只改位置（move），活动的不变。
 * - 每个标签记着读者离开它时在哪里（view），不过期（recall.ts 的 RECALL_FOR 只管不在标签里的回访）；换到它时那个位置待恢复，
 *   读者一动（readerMoved）就作废，免得页面画好以后把读者拽回去。
 * - 请求号：每次要去别的地方先 begin，异步的那一步做完时 latest 不是它就作罢，最后一下算数（以前是 navigation.ts 的 moves）。
 * - 序列化和规范化：类型、上限、截断，给页面重新载入和桌面版的会话文件用。
 * - 跟着文件走（TB7，state/tabFiles.ts，docs/workbench.md「A tab follows its file」）：文件换了条目（被别的程序移到另一个文件夹、记录并进了另一条），
 *   follow 把标签的键换成新的；tabOf 说哪个标签开着一个 target（同一个文件）。
 * - 视图（face，A5 源码视图，docs/workbench.md「Source view」）：文档的标签记着它显示的是文档视图（没有 face）还是源码（source）、原文（raw）；
 *   去重照旧按文件 id（同一个文件的两种视图是同一个标签，换视图就是在这个标签里换），报告区的键带 ?view=（tabKey），两种视图的位置分开记。
 * - 分屏（桌面版，docs/workbench.md「Split view」，state/split.ts）：存下来的标签多一个可选的 split（另一栏的标签的下标和左右、比例），
 *   规范化、截断时跟着标签挪（splitIn、savedOf）；另一栏的页面载入时按它自己的标签取位置（takeView 的 tab）。
 * 纯模块：不碰界面、地址栏、会话，也不 import 工作台别的模块（单元测试 tests/unit/tabs.mjs 直接 import 它）。navigation.ts 是唯一写它的，
 * navStore.current 就是活动标签的 target。浏览器版也有标签（用户 2026-12-17 第 46、55 条：分屏、侧栏和搜索的 Ctrl/⌘+点击、中键、双击开出来的；浏览器的键照旧归浏览器，state/tabOpen.ts）。
 * 单独一个 store，不放进 navStore：标签每变一次不让 navStore 的订阅者跟着重画。
 */

/** file：「全部文件」里打不开的一个文件的信息页（A4，键 ~fp-<文件夹 id>/<相对路径>），或单独查看的一个文件（预览授权，键 ~pv-<id>/<它的名字>） */
export type TabKind = 'document' | 'page' | 'extension' | 'file';
/** 文档的另一种视图（A5）：源码（Markdown、Gallery 文档、普通网页），原文（CSV、JSONL）；没有时是文档视图 */
export type TabFace = 'source' | 'raw';
export const TAB_FACES: readonly TabFace[] = ['source', 'raw'];
/** 标签里打开着的：和 navigation.ts 的 Current 同一个样子；face 只有文档有 */
export interface TabTarget { readonly kind: TabKind; readonly slug: string; readonly face?: TabFace }
/**
 * side：在右侧（分屏的另一栏）打开（Alt+点击、快速打开的 Alt+Enter、菜单里的「在右侧打开」，state/splitNav.ts openToSide；navigation.ts goTo 认它，这里的 open 当 new）。
 * right：「向右分屏…」里选的，总在右边那一栏（splitNav.ts openToRight，也是 goTo 认它）。
 * 侧栏、搜索结果的 Ctrl/⌘+点击和中键桌面版、浏览器版都是 new（用户 2026-12-17 第 55 条，state/tabOpen.ts clickIntent）
 */
export type OpenIntent = 'replace' | 'new' | 'activate' | 'side' | 'right';
/** 读者在一页的哪里：至少有滚动位置，别的照那一页的 viewNow / placeIn（和 recall.ts 的 LeftView 一样） */
export type TabView = { x: number; y: number } & Record<string, unknown>;
export interface Tab {
  /** 这个窗口里的标签 id（t1、t2…），重新载入、恢复时另发 */
  readonly id: string;
  readonly target: TabTarget;
  /** 读者离开它时在哪里，不过期；没离开过、换了别的文档的 null */
  readonly view: TabView | null;
  /** 知道的最后一个标题（恢复时、文件找不到时显示），不知道时 '' */
  readonly title: string;
  /**
   * 读者上次离开它时，页面交出还在等的修改以后的回执（session/guard.ts leaveReport，src/shared/save-receipt.mjs）：只记没全写进文件的
   * （stored 只在这个浏览器里，held 有卡片，unstored 哪里都没存住），标签条上它的点（TabBar.tsx）。换回这个标签时清掉，那时它的页面自己说
   */
  readonly left?: Exclude<SaveOutcome, 'written' | 'nothing'>;
}
export interface TabsState { readonly tabs: readonly Tab[]; readonly active: string | null }

/** 存下来的标签（sessionStorage、桌面版的会话文件）：这个版本 */
export const TABS_VERSION = 1;
/** 存下来时一个窗口最多几个（活动的那个和它两边的）；开着的不设上限，放不下的进溢出菜单 */
export const MOST_TABS = 50;
/** 键最长几个字：再长的不是 Gallery 的键，丢掉（截短的键什么也指不到） */
export const MOST_SLUG = 512;
/** 标题最长几个字，长了截短 */
export const MOST_TITLE = 200;
/** 一个位置最多几个字节（JSON，UTF-8），大了不存这个位置 */
export const MOST_VIEW = 2048;
/** 存下来的整份最多几个字节（桌面版的会话 IPC 收 256 KB） */
export const MOST_BYTES = 256 * 1024;
/** 存下来的分屏的比例夹在 SPLIT_LEAST..1 − SPLIT_LEAST（读的时候不知道窗口多宽，用的时候再按每栏 360 夹：split.ts clampRatio）；不是有限的数时是一半 */
export const SPLIT_LEAST = 0.05;

/**
 * 存下来的分屏（SavedTabs 可选的 split；分屏 SV4，state/split.ts savedSplit、readSplit）：other 是另一栏的标签在存下来的标签里的下标，
 * 焦点栏的标签是 SavedTabs.active。face 只在两栏显示同一个标签时有：另一栏的视图（没有 = 文档视图）。left 说哪一栏在左边，focus 说哪一栏有焦点
 * （工作台写的总是 'active'），ratio 是左栏占报告区的比例。没有这个字段的标签（v1 一直如此）是单栏；比工作台旧的主进程读到会丢掉它。
 * aside（第 88 条起）：另一栏自己的标签（下标，含 other），只在不止一个时写；没有时另一栏只有 other 那一个，别的都是焦点栏的（state/split.ts groupOf）
 */
export interface SavedSplit {
  other: number;
  face?: TabFace;
  left: 'active' | 'other';
  ratio: number;
  focus: 'active' | 'other';
  aside?: number[];
}

/** 存下来的一个窗口的标签 */
export interface SavedTabs {
  v: number;
  active: number;
  tabs: Array<{ kind: TabKind; slug: string; face?: TabFace; title?: string; view?: TabView }>;
  split?: SavedSplit;
}
/** 规范化以后的：标签按顺序，active 是下标；split 的 other 也是规范化以后的下标 */
export interface NormalTabs { active: number; tabs: Array<{ target: TabTarget; title: string; view: TabView | null }>; split?: SavedSplit }

/** 报告区里这一页的键：自定义页 @<slug>，文档和扩展的条目就是 slug，文档的源码、原文视图再接 ?view=<face>（recall.ts、ReportView 用的） */
export const tabKey = (target: TabTarget) => (target.kind === 'page' ? `@${target.slug}` : target.kind === 'document' && target.face ? `${target.slug}?view=${target.face}` : target.slug);
const FACED = /\?view=(source|raw)$/;
/** 键里的条目（去掉 ?view=） */
export const keyEntry = (key: string) => key.replace(FACED, '');
/** 键里的视图（?view= 后面的），文档视图、别的键 null */
export const keyFace = (key: string): TabFace | null => (FACED.exec(key)?.[1] as TabFace | undefined) ?? null;
/** 两个 target 是不是同一个（种类、键、视图都一样） */
export const sameTarget = (a: TabTarget | null | undefined, b: TabTarget | null | undefined) => a?.kind === b?.kind && a?.slug === b?.slug && (a?.face ?? null) === (b?.face ?? null);
/** 一个 target 的拷贝（只有 kind、slug、face：不带别的字段） */
const copyTarget = (target: TabTarget): TabTarget => ({ kind: target.kind, slug: target.slug, ...(target.kind === 'document' && target.face ? { face: target.face } : {}) });

/** 去重用的身份：文件夹里的文档是它的文件 id，别的是种类和键 */
export function identityOf(target: TabTarget) {
  const file = target.kind === 'document' ? fileOfEntry(target.slug) : null;
  return file ? `file:${file}` : `${target.kind}:${target.slug}`;
}

/** 报告区的键 key 指的是不是 target：同一个键，或同一个文件 id 的文档 */
function names(target: TabTarget, key: string) {
  if (tabKey(target) === key) return true;
  const file = target.kind === 'document' ? fileOfEntry(target.slug) : null;
  return file !== null && file === fileOfEntry(keyEntry(key));
}

const KINDS: readonly TabKind[] = ['document', 'page', 'extension', 'file'];
/** 各种键的样子（只看形状：打不打得开由 goTo 按列表核对） */
const SHAPES: Record<TabKind, RegExp> = {
  document: /^~[^\s/]+\/\S+$/,
  extension: /^~[^\s/]+\/[^\s/]+$/,
  page: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
  // 文件夹里一个文件的信息页 ~fp-<文件夹 id>/<相对路径>，或单独查看的一个文件（预览授权）~pv-<id>/<它的名字>（一个名字，没有 /；navigation.ts grantSlug）
  file: /^~(?:fp-[a-z2-7]{26}\/[^/].*|pv-[a-z2-7]{26}\/[^/]+)$/,
};
const CONTROL = /[\u0000-\u001f\u007f]/;
const CONTROLS = /[\u0000-\u001f\u007f]+/g;

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** 一个标题：去掉控制字符，最多 MOST_TITLE 个字（按字，不切开代理对），长了末尾一个省略号（跨窗口交接的记录也照它：state/windowHandoff.ts） */
export function titleOf(value: unknown) {
  if (typeof value !== 'string') return '';
  const chars = Array.from(value.replace(CONTROLS, ' ').trim());
  return chars.length > MOST_TITLE ? `${chars.slice(0, MOST_TITLE - 1).join('')}…` : chars.join('');
}

/** 一个位置：有限的 x、y，读得成 JSON，不超过 MOST_VIEW 字节；复制一份。不是的 null */
export function viewOf(value: unknown): TabView | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  try {
    const text = JSON.stringify(value);
    return bytes(text) <= MOST_VIEW ? JSON.parse(text) as TabView : null;
  } catch {
    return null;
  }
}

/** 一个标签存下来的样子读成 target：种类认得、键是字符串、不太长、没有控制字符、形状对；不是的 null（跨窗口交接的记录也照它：state/windowHandoff.ts） */
export function targetOf(value: unknown): TabTarget | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, slug } = value as { kind?: unknown; slug?: unknown };
  if (typeof kind !== 'string' || !KINDS.includes(kind as TabKind) || typeof slug !== 'string') return null;
  if (!slug || slug.length > MOST_SLUG || CONTROL.test(slug) || !SHAPES[kind as TabKind].test(slug)) return null;
  const { face } = value as { face?: unknown };
  return kind === 'document' && TAB_FACES.includes(face as TabFace) ? { kind: 'document', slug, face: face as TabFace } : { kind: kind as TabKind, slug };
}

/**
 * 读进来的分屏（SavedTabs 的 split，谁都可能写坏）规范化，规矩和 state/split.ts readSplit 一样（主进程 desktop/main/session.cjs 照抄）：
 * kept 是规范化以后的标签，active 是活动的下标，origin[i] 是 kept[i] 在读进来的标签里原来的下标（规范化丢掉了重复的、读不成的、太多的）。
 * - 不是对象、other 不是指着一个留下的标签的整数（指着丢掉的也算）、两栏是同一个文件却是两个标签、同一个标签两栏视图一样（或不是文档）、
 *   焦点在另一栏而两栏是同一个标签（无从说哪一栏是哪个视图）：null，单栏；
 * - left、focus 认 'other'，别的都当 'active'；ratio 不是有限的数时 0.5，越界的夹回 SPLIT_LEAST..1 − SPLIT_LEAST；face 认 source、raw，只在两栏同一个标签时留。
 * - aside（另一栏自己的标签）：整数的下标照 origin 换成留下的，指着丢掉的、活动的（不是两栏同一个标签时）拿掉，总含 other；只剩 other 一个时不写；焦点在另一栏时不认。
 * 回规范化的样子（other、aside 是 kept 的下标）
 */
export function splitIn(raw: unknown, kept: ReadonlyArray<{ readonly target: TabTarget }>, active: number, origin: readonly number[]): SavedSplit | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { other, face, left, ratio, focus } = raw as Record<string, unknown>;
  if (typeof other !== 'number' || !Number.isInteger(other) || other < 0) return null;
  const at = origin.indexOf(other);
  if (at < 0 || at >= kept.length || !kept[active]) return null;
  const same = at === active;
  const focusOther = focus === 'other';
  if (same && (kept.length !== 1 || focusOther)) return null;
  const shown = same && TAB_FACES.includes(face as TabFace) ? face as TabFace : null;
  const target = kept[active].target;
  if (same ? target.kind !== 'document' || (target.face ?? null) === shown : identityOf(target) === identityOf(kept[at].target)) return null;
  const sane = typeof ratio === 'number' && Number.isFinite(ratio) ? Math.min(1 - SPLIT_LEAST, Math.max(SPLIT_LEAST, ratio)) : 0.5;
  const asked = (raw as Record<string, unknown>).aside;
  const listed = !focusOther && Array.isArray(asked)
    ? asked.filter((index): index is number => typeof index === 'number' && Number.isInteger(index) && index >= 0).map(index => origin.indexOf(index)).filter(index => index >= 0 && index < kept.length && (index !== active || same))
    : [];
  const aside = [...new Set([...listed, at])].sort((x, y) => x - y);
  return { other: at, ...(shown ? { face: shown } : {}), left: left === 'other' ? 'other' : 'active', ratio: sane, focus: focusOther ? 'other' : 'active', ...(aside.length > 1 ? { aside } : {}) };
}

/**
 * 读进来的标签（sessionStorage、会话文件，谁都可能写坏）规范化：版本对、是数组；每一个照 targetOf、titleOf、viewOf，不认的丢掉；
 * 同一个文件只留第一个（活动的是后面重复的那个时，活动的换成留下的）；多于 MOST_TABS 个时留活动的和它两边的；active 不是范围里的整数时 0。
 * 带着分屏（split）的，照留下的标签核对、改成留下的下标（splitIn），读不成的丢掉（单栏）。一个都不剩时 null
 */
export function normalizeTabs(raw: unknown): NormalTabs | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { v, tabs, active, split } = raw as { v?: unknown; tabs?: unknown; active?: unknown; split?: unknown };
  if (v !== TABS_VERSION || !Array.isArray(tabs)) return null;
  const asked = typeof active === 'number' && Number.isInteger(active) && active >= 0 && active < tabs.length ? active : 0;
  const kept: NormalTabs['tabs'] = [];
  /** 留下的每一个在读进来的标签里原来的下标 */
  const origin: number[] = [];
  const seen = new Map<string, number>();
  let at = -1;
  tabs.forEach((item, index) => {
    const target = targetOf(item);
    if (!target) return;
    const id = identityOf(target);
    const before = seen.get(id);
    if (before !== undefined) {
      if (index === asked) at = before;
      return;
    }
    seen.set(id, kept.length);
    if (index === asked) at = kept.length;
    const { title, view } = item as { title?: unknown; view?: unknown };
    kept.push({ target, title: titleOf(title), view: viewOf(view) });
    origin.push(index);
  });
  if (!kept.length) return null;
  if (at < 0) at = 0;
  let start = 0;
  let list = kept;
  if (kept.length > MOST_TABS) {
    start = Math.min(Math.max(0, at - Math.floor(MOST_TABS / 2)), kept.length - MOST_TABS);
    list = kept.slice(start, start + MOST_TABS);
  }
  const shown = split === undefined ? null : splitIn(split, list, at - start, origin.slice(start, start + list.length));
  return { active: at - start, tabs: list, ...(shown ? { split: shown } : {}) };
}

/**
 * 规范化的标签写成存下来的样子；整份超过 MOST_BYTES 时先去掉离活动的最远的位置，再去掉离它最远的标签。
 * 分屏时另一栏的标签和活动的一样留到最后（两栏都显示着），去掉的标签在它前面时它的下标跟着挪
 */
export function savedOf(normal: NormalTabs): SavedTabs {
  const entries = normal.tabs.map(({ target, title, view }) => ({ target, title, view }));
  let active = normal.active;
  let other = normal.split ? normal.split.other : -1;
  // 另一栏自己的标签（下标，跟着去掉的标签挪；只剩一个时不写）
  let aside = normal.split?.aside ? [...normal.split.aside] : [];
  const write = (): SavedTabs => {
    const { aside: _was, ...split } = normal.split ?? ({} as SavedSplit);
    return {
      v: TABS_VERSION,
      active,
      tabs: entries.map(({ target, title, view }) => ({ kind: target.kind, slug: target.slug, ...(target.face ? { face: target.face } : {}), ...(title ? { title } : {}), ...(view ? { view } : {}) })),
      ...(normal.split && other >= 0 ? { split: { ...split, other, ...(aside.length > 1 ? { aside } : {}) } } : {}),
    };
  };
  const distance = (index: number) => (index === other && index !== active ? 0.5 : Math.abs(index - active));
  const far = () => entries.map((_, index) => index).sort((a, b) => distance(b) - distance(a));
  for (const index of far()) {
    if (bytes(JSON.stringify(write())) <= MOST_BYTES) break;
    entries[index] = { ...entries[index], view: null };
  }
  while (entries.length > 1 && bytes(JSON.stringify(write())) > MOST_BYTES) {
    const index = far()[0];
    entries.splice(index, 1);
    if (index < active) active -= 1;
    if (index === other) other = -1;
    else if (index < other) other -= 1;
    aside = aside.filter(at => at !== index).map(at => (at > index ? at - 1 : at));
  }
  return write();
}

/** 一个窗口的标签：store 和改它的几个动作。工作台用下面的 docTabs；单元测试各建各的 */
export function createTabs() {
  let state: TabsState = { tabs: [], active: null };
  const listeners = new Set<() => void>();
  const store: Store<TabsState> = {
    get: () => state,
    set(next) {
      const value = typeof next === 'function' ? next(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach(fn => fn());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  let made = 0;
  let request = 0;
  let epoch = 0;
  /** 待恢复的位置：换到了哪个标签，那时读者动过几次 */
  let pending: { tab: string; epoch: number } | null = null;

  const newId = () => `t${(made += 1)}`;
  const activeTab = () => state.tabs.find(tab => tab.id === state.active) ?? null;
  /** 换成这些标签和这个活动的；都没变时不说（订阅者不白画一遍） */
  const commit = (tabs: readonly Tab[], active: string | null) => {
    if (tabs !== state.tabs || active !== state.active) store.set({ tabs, active });
  };
  /** 换到 tab：它不是活动的、记着位置时，那个位置待恢复 */
  const awaitFor = (tab: Tab | null) => {
    pending = tab && tab.id !== state.active && tab.view ? { tab: tab.id, epoch } : null;
  };

  /**
   * 打开 target：已经开着它（同一个文件）的换到那个标签（键换成这一个：文件跨文件夹移动过）；没开着的，new 开在活动标签右边，
   * replace 在活动标签里换（它记的位置和标题不再算数），没有标签时都开一个新的；activate 没开着时什么也不做、回 null。回活动的标签
   */
  function open(asked: TabTarget, intent: OpenIntent = 'replace'): Tab | null {
    const target = copyTarget(asked);
    const identity = identityOf(target);
    const found = state.tabs.find(tab => identityOf(tab.target) === identity) ?? null;
    const current = activeTab();
    if (found) {
      // 换回它：离开时记下的回执不再算数（它的页面自己说），键换成这一次的
      const tab = sameTarget(found.target, target) && !found.left ? found : { ...found, target, left: undefined };
      awaitFor(found);
      commit(tab === found ? state.tabs : state.tabs.map(item => (item === found ? tab : item)), tab.id);
      return tab;
    }
    if (intent === 'activate') return null;
    pending = null;
    if (intent === 'new' || intent === 'side' || !current) {
      const tab: Tab = { id: newId(), target, view: null, title: '' };
      const at = current ? state.tabs.indexOf(current) + 1 : state.tabs.length;
      commit([...state.tabs.slice(0, at), tab, ...state.tabs.slice(at)], tab.id);
      return tab;
    }
    const tab: Tab = { ...current, target, view: null, title: '', left: undefined };
    commit(state.tabs.map(item => (item === current ? tab : item)), tab.id);
    return tab;
  }

  /**
   * 双击侧栏的一行（用户 2026-12-17 第 56 条，navigation.ts openOwnTab）：活动标签 id 显示着的这一页（双击的第一下单击刚在它里面换上的）挪到它右边一个新标签里，
   * 新标签是活动的（标题照旧）；id 自己回到 back（换之前的那一页，它的标题、读者离开它时的位置，换回这个标签时回到那里）。id 不是活动的、
   * back 和它显示着的是同一个文件、back 已经开在别的标签里（一个文件一个标签）时什么也不动、回 null；回新开的标签
   */
  function part(id: string, back: { target: TabTarget; title?: string; view?: unknown }): Tab | null {
    const tab = state.tabs.find(item => item.id === id);
    const target = copyTarget(back.target);
    const identity = identityOf(target);
    if (!tab || tab.id !== state.active || state.tabs.some(item => identityOf(item.target) === identity)) return null;
    const made: Tab = { id: newId(), target: tab.target, view: null, title: tab.title };
    const kept: Tab = { id: tab.id, target, view: viewOf(back.view), title: titleOf(back.title) };
    const at = state.tabs.indexOf(tab);
    pending = null;
    commit([...state.tabs.slice(0, at), kept, made, ...state.tabs.slice(at + 1)], made.id);
    return made;
  }

  /**
   * 重新打开关掉的标签（state/reopenTab.ts）：在第 at 个的位置放回一个标签，带着它的标题和读者离开时的位置，不换过去（随后照换标签的规矩换到它，
   * navigation.ts switchTab，就回到那个位置）。已经有标签开着这个文件时是那一个，什么也不动
   */
  function insert(asked: TabTarget, { title, view, at }: { title: string; view: unknown; at: number }): Tab {
    const open = tabOf(asked);
    if (open) return open;
    const tab: Tab = { id: newId(), target: copyTarget(asked), view: viewOf(view), title: titleOf(title) };
    const place = Math.min(Math.max(0, Math.trunc(at)), state.tabs.length);
    commit([...state.tabs.slice(0, place), tab, ...state.tabs.slice(place)], state.active);
    return tab;
  }

  /** 关掉 id 那个标签时换到的：它右边的，没有右边的左边的，只有它一个时 null */
  function neighbor(id: string): Tab | null {
    const at = state.tabs.findIndex(tab => tab.id === id);
    if (at < 0) return null;
    return state.tabs[at + 1] ?? state.tabs[at - 1] ?? null;
  }

  /** 关掉 id 那个标签；它是活动的时换到 neighbor（它记着的位置待恢复）。回之后活动的标签 */
  function close(id: string): Tab | null {
    if (!state.tabs.some(tab => tab.id === id)) return activeTab();
    let active = state.active;
    if (active === id) {
      const next = neighbor(id);
      awaitFor(next);
      active = next?.id ?? null;
    } else if (pending?.tab === id) pending = null;
    commit(state.tabs.filter(tab => tab.id !== id), active);
    return activeTab();
  }

  /**
   * 把 id 那个标签挪到 before 那个的前面（null：挪到最后；标签条上按住左右拖动，TabBar.tsx）：只改顺序，活动的、各标签记着的都不变。
   * 没有 id、没有 before（拖着时它关掉了）、挪了等于没挪时什么也不动、回 false
   */
  function move(id: string, before: string | null): boolean {
    const tab = state.tabs.find(item => item.id === id);
    if (!tab || id === before) return false;
    const rest = state.tabs.filter(item => item !== tab);
    const at = before === null ? rest.length : rest.findIndex(item => item.id === before);
    if (at < 0) return false;
    const tabs = [...rest.slice(0, at), tab, ...rest.slice(at)];
    if (tabs.every((item, index) => item === state.tabs[index])) return false;
    commit(tabs, state.active);
    return true;
  }

  /** 按位置从活动的往后（1）或往前（-1）数一个，两头接上；不到两个标签时 null */
  function cycle(step: number): Tab | null {
    if (state.tabs.length < 2) return null;
    const at = Math.max(0, state.tabs.findIndex(tab => tab.id === state.active));
    const count = state.tabs.length;
    return state.tabs[(((at + Math.trunc(step)) % count) + count) % count];
  }

  /** 读者离开了 key 那一页，在 view 那里：开着它的标签记下（不过期）；没有标签开着它（在同一个标签里换走了）什么也不记 */
  function keepView(key: string, view: unknown) {
    const kept = viewOf(view);
    if (!kept) return;
    const tab = state.tabs.find(item => names(item.target, key));
    if (tab) commit(state.tabs.map(item => (item === tab ? { ...tab, view: kept } : item)), state.active);
  }

  /**
   * 要显示 key 那一页（活动标签的）：刚换到这个标签、它记着位置、读者从那时起没动过时，回那个位置；别的 null。只取一次。
   * tab：分屏的另一栏（不是活动标签）载入它的标签 tab 的页面（会话恢复、换到那一栏）：那个标签记着的位置（它的键正是 key 时：
   * 同一个标签两栏各一种视图时，另一栏的视图不是标签的，位置不是它的），不碰活动标签待恢复的那一个
   */
  function takeView(key: string, { tab: side }: { tab?: string } = {}): TabView | null {
    if (side !== undefined) {
      const held = state.tabs.find(item => item.id === side);
      return held && tabKey(held.target) === key ? held.view : null;
    }
    const asked = pending;
    pending = null;
    if (!asked || asked.epoch !== epoch || asked.tab !== state.active) return null;
    const tab = activeTab();
    return tab && names(tab.target, key) ? tab.view : null;
  }

  /** 读者动了（滚轮、按键、按下）：待恢复的位置作废 */
  function readerMoved() {
    epoch += 1;
  }

  /** 要去别的地方：一个新的请求号 */
  const begin = () => (request += 1);
  /** 请求号 n 还是不是最新的（之后没有别的要去的地方） */
  const latest = (n: number) => n === request;

  /**
   * 读者离开了 key 那一页，页面回了这个回执（outcome，session/guard.ts leaveReport）：开着它、已经不是活动的那个标签记下没全写进文件的
   * （stored、held、unstored），写进了的、没有在等的（written、nothing）清掉。回执晚到、读者已经换回了它（它又是活动的）时不记
   */
  function noteLeft(key: string, outcome: SaveOutcome) {
    const tab = state.tabs.find(item => names(item.target, key));
    if (!tab || tab.id === state.active) return;
    const left = outcome === 'written' || outcome === 'nothing' ? undefined : outcome;
    if (tab.left !== left) commit(state.tabs.map(item => (item === tab ? { ...tab, left } : item)), state.active);
  }

  /**
   * 不是活动的标签 id 换成显示 target（同一个文件的另一种视图；分屏 SV6：焦点栏离开两栏同一个标签以后，标签的视图换成另一栏显示的那一种，
   * state/splitNav.ts）。位置、标题、回执照旧；它是活动的、不是同一个文件、已经是这个视图时什么也不动
   */
  function showAs(id: string, asked: TabTarget) {
    const tab = state.tabs.find(item => item.id === id);
    const target = copyTarget(asked);
    if (!tab || id === state.active || identityOf(tab.target) !== identityOf(target) || sameTarget(tab.target, target)) return;
    commit(state.tabs.map(item => (item === tab ? { ...tab, target } : item)), state.active);
  }

  /** 开着 target 的标签（同一个文件 id 的文档、同一个键的别的），没有时 null */
  function tabOf(target: TabTarget): Tab | null {
    const identity = identityOf(target);
    return state.tabs.find(tab => identityOf(tab.target) === identity) ?? null;
  }

  /**
   * 标签开着的文件换了条目（TB7：服务器说条目 from 的文件现在是 to：别的程序把它移到了另一个文件夹，记录并进了另一条）：开着 from 的那个文档标签
   * 的键换成 to，视图、位置、标题、回执照旧。to 的文件已经开在另一个标签里（并进了它开着的那一篇）时这个标签拿掉，它是活动的就换到那一个。
   * 回现在开着 to 的标签；没有开着 from 的、from 就是 to 时 null，什么也不动
   */
  function follow(from: string, to: string): Tab | null {
    const tab = state.tabs.find(item => item.target.kind === 'document' && item.target.slug === from);
    if (!tab || from === to) return null;
    const target: TabTarget = { ...tab.target, slug: to };
    const other = state.tabs.find(item => item !== tab && identityOf(item.target) === identityOf(target));
    if (other) {
      if (pending?.tab === tab.id) pending = null;
      commit(state.tabs.filter(item => item !== tab), state.active === tab.id ? other.id : state.active);
      return other;
    }
    const moved: Tab = { ...tab, target };
    commit(state.tabs.map(item => (item === tab ? moved : item)), state.active);
    return moved;
  }

  /** 开着 key 那一页的标签记下它的标题（截短） */
  function nameTab(key: string, title: string) {
    const tab = state.tabs.find(item => names(item.target, key));
    const named = titleOf(title);
    if (tab && tab.title !== named) commit(state.tabs.map(item => (item === tab ? { ...tab, title: named } : item)), state.active);
  }

  /** 存下来的样子（savedOf），没有标签时 null。split：分屏（state/split.ts savedSplit 照这些标签的顺序算的），跟着规范化、截断挪 */
  function serialize(split: SavedSplit | null = null): SavedTabs | null {
    if (!state.tabs.length) return null;
    const normal = normalizeTabs({
      v: TABS_VERSION,
      active: Math.max(0, state.tabs.findIndex(tab => tab.id === state.active)),
      tabs: state.tabs.map(({ target, title, view }) => ({ kind: target.kind, slug: target.slug, face: target.face, title, view })),
      ...(split ? { split } : {}),
    });
    return normal ? savedOf(normal) : null;
  }

  /** 照存下来的换掉全部标签（规范化以后，另发 id，不恢复位置：活动的那一页照它自己的规矩）。读不成的不动、回 null；回活动的标签 */
  function restore(raw: unknown): Tab | null {
    const normal = normalizeTabs(raw);
    if (!normal) return null;
    const tabs = normal.tabs.map(({ target, title, view }): Tab => ({ id: newId(), target, title, view }));
    pending = null;
    commit(tabs, tabs[normal.active].id);
    return activeTab();
  }

  return { store, open, part, insert, neighbor, close, move, cycle, keepView, takeView, readerMoved, begin, latest, noteLeft, nameTab, tabOf, follow, showAs, serialize, restore, active: activeTab };
}

export type Tabs = ReturnType<typeof createTabs>;

/** 这个工作台窗口的标签（navigation.ts 改它，标签条读它） */
export const docTabs = createTabs();
export const tabsStore = docTabs.store;

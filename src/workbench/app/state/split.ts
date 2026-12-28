import { createStore } from '../lib/store';
import { identityOf, sameTarget, TAB_FACES } from './tabs';
import type { TabFace, TabsState, TabTarget } from './tabs';

/**
 * 左右分屏（docs/workbench.md「Split view」）的内核：分屏的状态和几个纯函数。桌面版和浏览器版都有（浏览器版从用户 2026-12-17 第 45 条起）。
 * - 想法：焦点栏就是现在的单栏。navStore.current、docTabs.active、sessionStore、顶栏、goTo 全部继续表示焦点栏，这里只多存“另一栏”：
 *   它显示哪个标签、什么目标（带视图）。单栏时 other 是 null，一切和没有这个模块时一样。
 * - 栏号 a、b 是固定的 DOM 槽，不表示左右：左右由 left 说（交换两侧只改它和比例，不挪 iframe，也不重载）。单栏时只有 focus 那一个槽。
 * - 比例 ratio 是左栏占“报告区去掉分隔线”的比例：左栏宽 = ratio × (宽 − DIVIDER)，右栏是余下的；每栏至少 PANE_MIN，报告区不到
 *   2 × PANE_MIN + DIVIDER 时折叠（folded：只显示焦点栏，另一栏还活着，放宽以后回来），所以折叠时比例不改，只在用的时候夹（clampRatio）。
 * - 同一个标签两栏都显示（同一个文件的两种视图：文档和源码、表格和原文）只在视图不同时允许（canShowBoth）；标签的 target.face 跟着焦点栏走，
 *   另一栏的视图在 other.target.face。显示不同标签时，other.target 就是那个标签的 target。
 * - 存下来（这个窗口的 sessionStorage，桌面版另有会话文件；savedSplit、readSplit）：SavedTabs 仍是 v1，多一个可选字段 split，指着存下来的标签的下标；
 *   没有这个字段的当单栏读，旧版读到会忽略，读不成的整个丢掉（单栏）。
 * - 热页和在线网页的预算：分屏时不留热页（另一栏就是活着、显示着的页面），在线网页每栏只留当前那一个（warmBudget、linkBudget）。
 * - 每栏自己的标签（用户 2026-12-18 第 88 条：分屏时顶栏也分成两条，标签条在各自栏里；一栏只有一个标签时 0.5.2 起也有标签条和 ×，排查记录 5.3）：标签照旧是窗口里的一个列表
 *   （去重、顺序都照它），另一栏的那几个记在 other.tabs（总含 other.tab），焦点栏的是余下的，加上活动标签（同一个标签两栏各一种视图时两栏都有它）：groupOf。
 *   新开的标签落在焦点栏；换焦点时两组跟着对调（splitNav.ts focusPane）；焦点栏换到另一组里没显示着的标签时它挪到焦点栏（reconcile）。
 * 纯模块：除了 splitStore 不碰界面、地址栏、会话，只用 tabs.ts 的类型和 identityOf（单元测试 tests/unit/split.mjs 用 esbuild 打包它）。
 * 本模块只管状态；改它的动作（focusPane、openToSide、关一侧……）在 state/splitNav.ts 或 navigation.ts，那一段才接界面。
 */

/** 栏号：固定的 DOM 槽，不表示左右 */
export type PaneId = 'a' | 'b';
export const PANES: readonly PaneId[] = ['a', 'b'];
/** 每栏最窄几个像素 */
export const PANE_MIN = 360;
/** 分隔线占几个像素（两栏之间，不属于任何一栏） */
export const DIVIDER = 1;
/** 开始分屏时的比例（双击分隔线也回到这里） */
export const DEFAULT_RATIO = 0.5;
/** 存下来、读进来的比例夹在这里面（不看窗口宽：读的时候不知道宽；用的时候再按宽夹，clampRatio） */
export const MIN_RATIO = 0.05;

/**
 * 另一栏（不是焦点的那一栏）显示的：它所在的槽，显示的标签 id，和显示的目标（带视图）。tabs：这一栏的标签（id，总含 tab；没有时只有 tab），
 * 焦点栏的是余下的（groupOf）
 */
export interface OtherPane { readonly pane: PaneId; readonly tab: string; readonly target: TabTarget; readonly tabs?: readonly string[] }
export interface SplitState {
  /** 焦点栏的槽；单栏时就是唯一那个槽 */
  readonly focus: PaneId;
  /** 另一栏；null 是单栏 */
  readonly other: OtherPane | null;
  /** 哪个槽在左边（交换两侧只改它） */
  readonly left: PaneId;
  /** 左栏占报告区的比例，0..1 */
  readonly ratio: number;
  /** 报告区太窄，只显示焦点栏（另一栏还活着，位置和草稿都在） */
  readonly folded: boolean;
}

/** 单栏：焦点在 a，没有另一栏 */
export const SINGLE: SplitState = { focus: 'a', other: null, left: 'a', ratio: DEFAULT_RATIO, folded: false };
export const splitStore = createStore<SplitState>(SINGLE);

/** 两栏都显示着（有另一栏，折叠也算：另一栏还活着） */
export const isSplit = (state: SplitState) => state.other !== null;
/** 另一个槽 */
export const otherSlot = (pane: PaneId): PaneId => (pane === 'a' ? 'b' : 'a');
/** 一个目标的视图：只有文档有（文档视图 null，源码 source，原文 raw） */
const faceOf = (target: TabTarget): TabFace | null => (target.kind === 'document' ? target.face ?? null : null);
const copyTarget = (target: TabTarget): TabTarget => (faceOf(target) ? { kind: target.kind, slug: target.slug, face: faceOf(target) as TabFace } : { kind: target.kind, slug: target.slug });
/** target 换成视图 face（null：文档视图）；不是文档的照旧 */
const withFace = (target: TabTarget, face: TabFace | null): TabTarget => (target.kind !== 'document' ? target : face ? { kind: target.kind, slug: target.slug, face } : { kind: target.kind, slug: target.slug });

/** 比例读成有限的数：不是数的、没有的是 DEFAULT_RATIO */
const finite = (ratio: unknown) => (typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : DEFAULT_RATIO);
/** 存下来、读进来的比例：不是数的 DEFAULT_RATIO，越界的夹回 MIN_RATIO..1 − MIN_RATIO */
const sane = (ratio: unknown) => Math.min(1 - MIN_RATIO, Math.max(MIN_RATIO, finite(ratio)));

// ---------- 宽度、比例、折叠 ----------

/** 报告区宽 width（像素）放不下两栏（每栏至少 PANE_MIN，加一条分隔线）：折叠。宽不知道（不是有限的数）时不折叠 */
export const foldsAt = (width: number) => Number.isFinite(width) && width < 2 * PANE_MIN + DIVIDER;

/**
 * 比例 ratio 在宽 width 的报告区里夹到每栏至少 PANE_MIN 以内。放不下两栏（折叠）或宽不知道时不夹，只把比例读成 0..1 的数
 * （折叠时比例不改，放宽以后照原样回来）
 */
export function clampRatio(ratio: number, width: number) {
  const value = Math.min(1, Math.max(0, finite(ratio)));
  if (!Number.isFinite(width) || foldsAt(width)) return value;
  const least = PANE_MIN / (width - DIVIDER);
  return Math.min(1 - least, Math.max(least, value));
}

/** 宽 width 的报告区里左右两栏各几个像素（比例先夹过，两栏加分隔线正好是 width）；折叠或宽不知道时 null */
export function paneWidths(ratio: number, width: number): { left: number; right: number } | null {
  if (!Number.isFinite(width) || foldsAt(width)) return null;
  const room = width - DIVIDER;
  const left = Math.round(clampRatio(ratio, width) * room);
  return { left, right: room - left };
}

/** 交换两侧：左边换成另一个槽，比例变成 1 − r（原来在左的那一栏在右边，宽度不变）。单栏时原样回 */
export function swapped(state: SplitState): SplitState {
  if (!state.other) return state;
  return { ...state, left: otherSlot(state.left), ratio: 1 - state.ratio };
}

/** 收成单栏（另一栏关了、取消分屏、标签不见了）：焦点栏占满，左边就是它，比例和折叠回到开头 */
export function collapsed(state: SplitState): SplitState {
  return state.other === null && state.left === state.focus && state.ratio === DEFAULT_RATIO && !state.folded ? state : { ...SINGLE, focus: state.focus, left: state.focus };
}

// ---------- 哪个标签在哪一栏 ----------

/** 标签 tabId 显示在哪些栏：焦点栏（焦点栏显示的是 active，docTabs.active）和另一栏；同一个标签两栏都显示时两个（焦点栏在前）；都没有 [] */
export function panesOfTab(state: SplitState, tabId: string, active: string | null): PaneId[] {
  const panes: PaneId[] = [];
  if (active !== null && tabId === active) panes.push(state.focus);
  if (state.other && tabId === state.other.tab) panes.push(state.other.pane);
  return panes;
}
/** 标签 tabId 显示在哪一栏（同一个标签两栏都显示时是焦点栏）；没有 null */
export const paneOfTab = (state: SplitState, tabId: string, active: string | null): PaneId | null => panesOfTab(state, tabId, active)[0] ?? null;

/** 另一栏的标签（id）：other.tabs，没有时只有它显示着的那一个 */
const asideOf = (other: OtherPane): readonly string[] => other.tabs ?? [other.tab];

/**
 * pane 那一栏的标签（id，照窗口里标签的顺序）：另一栏的是 other.tabs（总含它显示着的那一个），焦点栏的是余下的加上活动标签
 * （同一个标签两栏各一种视图时两栏都有它）。单栏时焦点栏是全部、别的槽是 []
 */
export function groupOf(state: SplitState, tabs: TabsState, pane: PaneId): string[] {
  const ids = tabs.tabs.map(tab => tab.id);
  const other = state.other;
  if (!other) return pane === state.focus ? ids : [];
  const aside = new Set(asideOf(other));
  aside.add(other.tab);
  if (pane === other.pane) return ids.filter(id => aside.has(id));
  if (pane !== state.focus) return [];
  return ids.filter(id => !aside.has(id) || id === tabs.active);
}

/** 一条标签条（ids，照顺序）上离 id 最近的另一个：左边的，左边没有就右边的（用户 2026-12-28：「左边没有就右边，就近」）；只有它、没有它时 null */
export function nearestIn(ids: readonly string[], id: string): string | null {
  const at = ids.indexOf(id);
  return at < 0 ? null : ids[at - 1] ?? ids[at + 1] ?? null;
}

/** 标签 tabId 在哪一栏的那一组（groupOf）里：另一栏的（它显示着的、两栏同一个标签时是焦点栏）、焦点栏的 */
export function groupOfTab(state: SplitState, tabId: string, active: string | null): PaneId {
  const other = state.other;
  if (!other || tabId === active) return state.focus;
  return asideOf(other).includes(tabId) || tabId === other.tab ? other.pane : state.focus;
}

/**
 * 另一栏的那一组照现在的标签核对（reconcile 里用）：不在了的拿掉，焦点栏显示着的（活动标签，它不是另一栏显示着的那一个）挪到焦点栏，
 * 总含 other.tab，照窗口里标签的顺序。和原来一样时回原来的数组（没有时 undefined：只有 other.tab）
 */
function asideIn(other: OtherPane, tabs: TabsState): readonly string[] | undefined {
  const kept = new Set(asideOf(other));
  const next = tabs.tabs.map(tab => tab.id).filter(id => id === other.tab || (kept.has(id) && id !== tabs.active));
  if (next.length < 2) return undefined;
  if (!other.tabs) return next;
  return next.length === other.tabs.length && next.every((id, at) => id === other.tabs![at]) ? other.tabs : next;
}

/**
 * 两个目标能不能在两栏里同时显示：不是同一个页面（不同文件、不同种类、不同键）总可以；同一个文件只在单标签里、视图不同时可以
 * （文档视图和源码，表格和原文）。同一个文件的同一种视图在两栏各开一份是两个写入方，不允许
 */
export function canShowBoth(a: TabTarget, b: TabTarget) {
  if (identityOf(a) !== identityOf(b)) return true;
  return a.kind === 'document' && b.kind === 'document' && faceOf(a) !== faceOf(b);
}

/**
 * 同一个文件并排（分屏 SV6）：target 显示着的时候，它的另一种视图能开到旁边的有哪些。faces 是它的格式有的视图（navigation.ts facesOf）。
 * 文档视图（没有 face）时是它有的每一种（Markdown、两种 HTML 的源码，CSV、JSONL 的原文）；源码、原文时是文档视图（null）；不是文档、没有别的视图时 []
 */
export function sideFaces(target: TabTarget, faces: readonly TabFace[]): Array<TabFace | null> {
  if (target.kind !== 'document') return [];
  const face = faceOf(target);
  if (face) return faces.includes(face) ? [null] : [];
  return TAB_FACES.filter(one => faces.includes(one));
}

/**
 * 照现在的标签核对分屏：另一栏的标签不见了（关了、没有活动的标签）、和焦点栏是同一个文件的同一种视图、同一个文件却是两个标签，都收成单栏。
 * 显示不同标签的，另一栏的目标换成那个标签现在的键（标签换了键：tabFiles.ts 的 followTab 改的是标签），视图是另一栏自己的：
 * 另一栏的视图只在它有焦点时换（换视图都在焦点栏），标签的视图和它不同只在焦点栏刚离开两栏同一个标签时（SV6：标签的视图是焦点栏那一种，
 * splitNav.ts 随后把标签的视图换成另一栏的）。一切都对时回原来那个对象（订阅的人不白画一遍）
 */
export function reconcile(state: SplitState, tabs: TabsState): SplitState {
  const other = state.other;
  if (!other) return state;
  const focusTab = tabs.tabs.find(tab => tab.id === tabs.active);
  const tab = tabs.tabs.find(item => item.id === other.tab);
  if (!focusTab || !tab || other.pane === state.focus) return collapsed(state);
  if (tab === focusTab) {
    // 同一个标签两栏：另一栏的视图就是 other.target 的，要和标签的（焦点栏的）不同，而且是同一个文件
    if (tabs.tabs.length !== 1 || identityOf(other.target) !== identityOf(tab.target) || !canShowBoth(tab.target, other.target)) return collapsed(state);
    // 标签换了键（文件移到了别的文件夹，followTab）：另一栏也换成新键，视图还是它自己的（和另一栏自己的标签跟着文件走一样）
    const moved = withFace(copyTarget(tab.target), faceOf(other.target));
    return withAside(state, sameTarget(moved, other.target) ? other.target : moved, tabs);
  }
  if (identityOf(tab.target) === identityOf(focusTab.target)) return collapsed(state);
  const target = withFace(copyTarget(tab.target), identityOf(tab.target) === identityOf(other.target) ? faceOf(other.target) : faceOf(tab.target));
  return withAside(state, sameTarget(target, other.target) ? other.target : target, tabs);
}

/** reconcile 的最后一步：另一栏的目标换成 target、它的那一组照现在的标签核对（asideIn）；都没变时回原来那个对象 */
function withAside(state: SplitState, target: TabTarget, tabs: TabsState): SplitState {
  const other = state.other!;
  const aside = asideIn(other, tabs);
  if (target === other.target && aside === other.tabs) return state;
  const { tabs: _drop, ...rest } = other;
  return { ...state, other: { ...rest, target, ...(aside ? { tabs: aside } : {}) } };
}

// ---------- 预算 ----------

/** 能留几个离开了、藏着的页面（ReportView.tsx keepsPage）：单栏时 whole（这台机器能留的，features/report/keep.ts），分屏时 0（另一栏就是活着、显示着的页面） */
export const warmBudget = (state: SplitState, whole: number) => (state.other ? 0 : whole);
/** 一个窗口里能留几个在线网页（LinkView.tsx）：单栏时 whole（现在的数），分屏时每栏只留当前那一个 */
export const linkBudget = (state: SplitState, whole: number) => (state.other ? 1 : whole);

// ---------- 存下来、读进来 ----------

/**
 * 存下来的分屏（SavedTabs 里可选的 split 字段）：other 是另一栏的标签在存下来的标签里的下标，active 是焦点栏的标签（SavedTabs.active）。
 * face 只在两栏显示同一个标签时有：另一栏的视图（没有 = 文档视图）。left 说哪一栏在左边，focus 说哪一栏有焦点；
 * 焦点栏的标签就是活动标签，所以写的时候 focus 总是 'active'（读到 'other' 照样认：焦点在另一栏的标签上）
 */
export interface SavedSplit {
  other: number;
  face?: TabFace;
  left: 'active' | 'other';
  ratio: number;
  focus: 'active' | 'other';
  /** 另一栏的标签（下标，含 other；第 88 条起，只在另一栏不止一个标签时写）；没有时另一栏只有 other 那一个 */
  aside?: number[];
}

/**
 * 分屏存下来的样子，下标指着 tabs.tabs 的顺序（存下来的标签不是全部、或者顺序变了，照 readSplit 的 origin 另算）。
 * 单栏、标签不在了、同一个标签两栏视图一样时 null
 */
export function savedSplit(state: SplitState, tabs: TabsState): SavedSplit | null {
  const other = state.other;
  if (!other) return null;
  const active = tabs.tabs.findIndex(tab => tab.id === tabs.active);
  const at = tabs.tabs.findIndex(tab => tab.id === other.tab);
  if (active < 0 || at < 0) return null;
  const same = at === active;
  if (same && (tabs.tabs.length !== 1 || identityOf(other.target) !== identityOf(tabs.tabs[active].target) || !canShowBoth(tabs.tabs[active].target, other.target))) return null;
  if (!same && identityOf(tabs.tabs[at].target) === identityOf(tabs.tabs[active].target)) return null;
  const face = same ? faceOf(other.target) : null;
  const aside = groupOf(state, tabs, other.pane).map(id => tabs.tabs.findIndex(tab => tab.id === id)).filter(index => index >= 0);
  return { other: at, ...(face ? { face } : {}), left: state.left === state.focus ? 'active' : 'other', ratio: sane(state.ratio), focus: 'active', ...(aside.length > 1 ? { aside } : {}) };
}

/** 读好的分屏：下标都指着给的标签（规范化以后的）；left 说哪一栏在左边，face 是另一栏的视图（只在两栏显示同一个标签时有意义） */
export interface ReadSplit {
  /** 焦点栏显示的标签的下标 */
  active: number;
  /** 另一栏显示的标签的下标；同一个标签两栏时和 active 一样 */
  other: number;
  /** 另一栏的视图（同一个标签两栏时：文档视图是 null）；不同标签时 null，那一栏的视图是它的标签的 */
  face: TabFace | null;
  left: 'focus' | 'other';
  ratio: number;
  /** 另一栏的标签（下标，含 other）：只在不止一个时有；没有时另一栏只有 other */
  aside?: number[];
}

/** 规范化的标签（tabs.ts 的 NormalTabs）要用到的：活动的下标和每个标签的目标 */
export interface SplitTabs { readonly active: number; readonly tabs: ReadonlyArray<{ readonly target: TabTarget }> }

/**
 * 读存下来的 split 字段（会话文件、sessionStorage：谁都可能写坏），tabs 是规范化以后的标签。
 * - 不是对象、没有 other、other 不是指着一个标签的整数、两栏是同一个文件却是两个标签、同一个标签两栏视图一样（或不是文档）：null，单栏；
 * - left、focus 认 'other'，别的都当 'active'；ratio 不是有限的数时 0.5，越界的夹回 MIN_RATIO..1 − MIN_RATIO；
 * - face 认 'source'、'raw'，别的当没有；只在同一个标签两栏时用；
 * - origin：规范化丢掉过标签（重复的、太多的）时，origin[i] 是 tabs.tabs[i] 在存下来的标签里原来的下标，other 照它找；指着丢掉的标签的丢掉分屏。不给就是 tabs.tabs 的下标。
 * - 焦点在另一栏的标签上（focus 'other'）：焦点栏显示 other 的标签，同一个标签两栏时无从说哪一栏是哪个视图，丢掉。
 * - aside（另一栏的标签，第 88 条）：整数的下标照 origin 找，指着丢掉的、不在的、焦点栏显示着的（不是同一个标签两栏时）拿掉，总含 other；
 *   只剩 other 一个、不是数组、焦点在另一栏（手写的）时不给（另一栏只有 other）。
 */
export function readSplit(raw: unknown, tabs: SplitTabs, origin?: readonly number[]): ReadSplit | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { other: asked, face: askedFace, left: askedLeft, ratio: askedRatio, focus: askedFocus } = raw as Record<string, unknown>;
  if (typeof asked !== 'number' || !Number.isInteger(asked) || asked < 0) return null;
  const count = tabs.tabs.length;
  const saved = typeof tabs.active === 'number' && Number.isInteger(tabs.active) && tabs.active >= 0 && tabs.active < count ? tabs.active : -1;
  const at = origin ? origin.indexOf(asked) : asked < count ? asked : -1;
  if (saved < 0 || at < 0 || at >= count) return null;
  const same = at === saved;
  const savedLeft = askedLeft === 'other' ? 'other' : 'active';
  const focusOther = askedFocus === 'other';
  if (same && (count !== 1 || focusOther)) return null;
  // 照焦点把“存下来的活动的、另一个”换成“焦点栏的、另一栏的”
  const active = focusOther ? at : saved;
  const other = focusOther ? saved : at;
  const face = same && TAB_FACES.includes(askedFace as TabFace) ? askedFace as TabFace : null;
  if (same) {
    if (tabs.tabs[active].target.kind !== 'document' || faceOf(tabs.tabs[active].target) === face) return null;
  } else if (identityOf(tabs.tabs[active].target) === identityOf(tabs.tabs[other].target)) return null;
  const leftIsActive = savedLeft === 'active';
  const askedAside = (raw as Record<string, unknown>).aside;
  const listed = !focusOther && Array.isArray(askedAside)
    ? askedAside.filter((index): index is number => typeof index === 'number' && Number.isInteger(index) && index >= 0)
      .map(index => (origin ? origin.indexOf(index) : index < count ? index : -1))
      .filter(index => index >= 0 && index < count && (index !== active || same))
    : [];
  const aside = [...new Set([...listed, other])].sort((x, y) => x - y);
  return { active, other, face: same ? face : null, left: leftIsActive !== focusOther ? 'focus' : 'other', ratio: sane(askedRatio), ...(aside.length > 1 ? { aside } : {}) };
}

/**
 * 读好的分屏变成分屏的状态：焦点栏在槽 a，另一栏在槽 b（tabs 是标签现在的列表，id 都发好了；下标照读的时候给的标签）。
 * 同一个标签两栏时另一栏的目标带 read.face，不同标签时是那个标签的目标。下标不在 tabs 里时 null。调用方要把 docTabs 的活动标签换成 tabs[read.active]
 */
export function splitOf(read: ReadSplit, tabs: ReadonlyArray<{ readonly id: string; readonly target: TabTarget }>): SplitState | null {
  const focusTab = tabs[read.active];
  const tab = tabs[read.other];
  if (!focusTab || !tab) return null;
  const target = read.active === read.other ? { kind: tab.target.kind, slug: tab.target.slug, ...(read.face ? { face: read.face } : {}) } : copyTarget(tab.target);
  const aside = (read.aside ?? []).map(index => tabs[index]?.id).filter((id): id is string => Boolean(id));
  return {
    focus: 'a',
    other: { pane: 'b', tab: tab.id, target, ...(aside.length > 1 ? { tabs: aside } : {}) },
    left: read.left === 'focus' ? 'a' : 'b',
    ratio: read.ratio,
    folded: false,
  };
}

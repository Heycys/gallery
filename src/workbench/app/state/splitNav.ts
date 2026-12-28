import { sourceReleased } from './splitHand';
import { leaveReport } from '../session/guard';
import { focusFree, paneFrame } from '../session/frames';
import { focusSession } from '../session/panes';
import { placeIn } from '../../../shared/reading-place.mjs';
import { faceChange } from './handoff';
import { navStore, openInPane, showFocused, type Current } from './navigation';
import { caretIn, leftPage, type LeftView } from './recall';
import { clampRatio, collapsed, DEFAULT_RATIO, groupOf, groupOfTab, isSplit, nearestIn, otherSlot, paneOfTab, reconcile, splitStore, swapped, type OtherPane, type PaneId, type SplitState } from './split';
import { docTabs, identityOf, tabKey, tabsStore, type TabTarget } from './tabs';

/**
 * 分屏的动作（docs/workbench.md「Split view」；分屏计划 SV3、SV4）：改分屏的状态（state/split.ts）、活动标签、current 和焦点栏的会话，一起改。
 * 想法照内核：焦点栏就是单栏，navStore.current、docTabs.active、sessionStore 都表示它；另一栏只在 splitStore.other 里。
 * 改的顺序要紧：先写 splitStore（两个槽显示的目标在它和 current 都换好之前不变），再换活动标签和 current，最后换焦点栏的会话
 * （showFocused 记读者在离开的标签的哪里时，读的还是原来那一栏的页面）。报告区（ReportView.tsx 的 ReportPanes）在下一帧照两者一起画，
 * 两个槽的目标都没变，页面不重载。
 * - focusPane：换焦点（点进另一栏、焦点进了另一栏的页面、页面转来快捷键、点另一栏的标签，打开另一栏正显示着的文件）：不离开、不重载、不等保存；
 * - keysTo：键盘的焦点跟着换过去（从工作台这边换的：点标签、打开另一栏正显示着的文件、关一侧；页面里的按下、聚焦自己就带着它）；
 * - openToSide：「在右侧打开」，经 navigation.ts goTo 的 pane（没分屏时开出第二栏，分屏时开在不是焦点的那一栏）；
 * - openToRight：「向右分屏…」里选的文件，总在右边那一栏；splitTabRight：标签右键的「向右分屏」；moveTabAcross：标签拖到另一栏的标签条上（用户 2026-12-28）：
 *   显示着的标签连它的页面一起过去，页面不重载；
 * - swapSides、setRatio：交换两侧（左右由 CSS order 定，页面不重载）、改比例；
 * - closeSide、unsplit：关闭一侧、取消分屏：那一栏的页面照常离开（leaveReport 的 pane，回答了才拆掉它），它的标签留在标签条上、记下回执，
 *   剩下的那一栏占满；关的是焦点栏时先把焦点换过去（current 先换，ensureCurrent 才不会自己打开一篇）；
 * - leaveBeside：文件要移走、删除、重新载入窗口之前，另一栏显示着它的也照常离开（workspace/commands.ts，焦点栏的它自己问）；
 *   转换格式、撤销转换不只离开：paneBeside 找到那一栏，先等它存完（session/guard.ts savedIn），存不进就不转。
 * - toSide、focusSide：入口（SV5：侧栏行的菜单、Alt+点击、快速打开、桌面菜单「视图」、快捷键、分隔线的菜单）要知道的：「在右侧打开」
 *   实际开在哪一边（分屏时开在不是焦点的那一栏，它可能在左边），和「聚焦左侧、右侧」。
 * 入口本身在各自的界面里（TabBar.tsx、openMenus.ts、SearchModal.tsx、ReportView.tsx 的分隔线、desktop.ts、shortcuts.ts）；这里只有动作。
 */

const copyTarget = (target: TabTarget): Current => ({ kind: target.kind, slug: target.slug, ...(target.kind === 'document' && target.face ? { face: target.face } : {}) });
const faceOf = (target: TabTarget) => (target.kind === 'document' ? target.face ?? null : null);

/**
 * 焦点换到 pane 那一栏（它是另一栏时；单栏、已经是焦点栏时什么也不做、回 false）：两栏对调，不离开、不重载、不等保存。
 * 活动标签换成那一栏的标签（按它的 id：other.tab；同一个标签的两种视图时只换标签的视图），current 换成那一栏的目标，地址跟着换、
 * 历史只换掉这一条，门面（sessionStore）换成那一栏的会话。每栏自己的标签（第 88 条，split.ts groupOf）跟着对调：原来焦点栏的那一组成了另一栏的（other.tabs），
 * 原来另一栏的那一组（不在新的 other.tabs 里的）就是焦点栏的
 */
export function focusPane(pane: PaneId): boolean {
  const split = splitStore.get();
  const other = split.other;
  if (!other || other.pane !== pane) return false;
  const { active: was, tabs } = docTabs.store.get();
  // 焦点栏还什么都没显示（恢复的分屏、工作台刚载入，ensureCurrent 还没打开它）：照活动标签的
  const from = navStore.get().current ?? tabs.find(item => item.id === was)?.target ?? null;
  const tab = tabs.find(item => item.id === other.tab);
  if (!from || !was || !tab) return false;
  docTabs.begin(); // 在途的打开（等交接的 goTo）不再算数
  const mine = groupOf(split, docTabs.store.get(), split.focus);
  splitStore.set({ ...split, focus: pane, other: { pane: split.focus, tab: was, target: copyTarget(from), ...(mine.length > 1 ? { tabs: mine } : {}) } });
  const now = docTabs.open(other.tab === was ? other.target : tab.target, 'activate');
  // 换到的标签记着的位置不恢复（它的页面一直显示着）
  docTabs.readerMoved();
  showFocused(now ? copyTarget(now.target) : copyTarget(other.target), now && now.id !== was ? was : null);
  focusSession(pane);
  return true;
}

/**
 * 键盘的焦点跟着焦点栏到 pane 那一栏（先 focusPane）：不从对话框、菜单、输入框里抢（focusFree）。那一栏的页面里有光标、或键盘还在另一栏里时给那一栏的页面
 * （光标回到它原来的地方，不滚动）；那一栏没有页面（网页、文件视图、还没载入）时只从另一栏里拿走：不然接着打的字落在不是焦点的那一栏的文档里
 */
export function keysTo(pane: PaneId) {
  const held = document.activeElement;
  const at = held instanceof HTMLElement ? held.closest<HTMLElement>('.report-pane[data-pane]')?.dataset.pane ?? null : null;
  if (at === pane || !focusFree()) return;
  const frame = paneFrame(pane);
  if (frame && (at || caretIn(viewIn(pane) as LeftView | null))) frame.focus({ preventScroll: true });
  else if (at) (held as HTMLElement).blur();
}

/** 保留 kept 那一栏时，多标签不能在旁边再开同一文件的另一种视图。拖放预览和打开共用。 */
export const blocksPairedView = (kept: TabTarget | null, asked: TabTarget) => tabsStore.get().tabs.length !== 1 && faceChange(kept, asked);

/**
 * 「在右侧打开」asked：没分屏时，原来的那一栏留着（不离开）、成了左边的另一栏，asked 在新标签里（开着的换到那个标签）、在另一个槽里打开，
 * 那里是焦点栏；分屏时开在不是焦点的那一栏（那一栏的页面照常离开，焦点给它）。asked 已经在某一栏显示着（同一种视图）时：焦点换过去
 * （另一栏的），或什么也不做（焦点栏的），回 true。显示着的文件的另一种视图（SV6）：并排，同一个标签两栏都显示（单栏时在另一个槽里开出来，
 * 原来那一页照旧写；分屏时在不是焦点的那一栏）。单栏、asked 就是显示着的那一个时 false。桌面版、浏览器版一样（用户 2026-12-17 第 45 条）
 */
export async function openToSide(asked: TabTarget, { fresh = false }: { fresh?: boolean } = {}): Promise<boolean> {
  const split = splitStore.get();
  const from = navStore.get().current;
  if (!from || !docTabs.store.get().active) return false;
  const id = identityOf(asked);
  const shown = id === identityOf(from) && faceOf(asked) === faceOf(from);
  if (blocksPairedView(from, asked)) return false;
  if (split.other) {
    if (shown) return true;
    if (id === identityOf(split.other.target)) return openInPane(copyTarget(asked), split.other.pane, { fresh });
    return openInPane(copyTarget(asked), split.other.pane, { intent: 'new', fresh });
  }
  if (shown) return false;
  return openInPane(copyTarget(asked), otherSlot(split.focus), { intent: 'new', fresh });
}

/**
 * 「向右分屏…」（顶栏空白处的右键、桌面菜单、Ctrl/⌘+Shift+\：快速打开里选的）：没分屏时照 openToSide；分屏时总在右边那一栏的新标签里
 * （openToSide 开在不是焦点的那一栏，它可能在左边）。它已经开在左边的标签里时，那个标签挪到右边（moveTabAcross；左边只有它一个时只换焦点过去）
 */
export async function openToRight(asked: TabTarget, { fresh = false }: { fresh?: boolean } = {}): Promise<boolean> {
  const split = splitStore.get();
  if (!split.other) return openToSide(asked, { fresh });
  const right = otherSlot(split.left);
  const state = docTabs.store.get();
  const held = state.tabs.find(tab => identityOf(tab.target) === identityOf(asked));
  if (held && groupOfTab(split, held.id, state.active) !== right) {
    if (canSplitRight(held.id)) return moveTabAcross(held.id);
    if (split.focus !== split.left && focusPane(split.left)) keysTo(split.left);
    return true;
  }
  return openInPane(copyTarget(asked), right, { intent: 'new', fresh });
}

/** 标签 id 现在能不能「向右分屏」（菜单里灰不灰）：它在左边（没分屏也算），旁边还有别的标签留在左边 */
export function canSplitRight(id: string): boolean {
  const split = splitStore.get();
  const state = docTabs.store.get();
  if (state.tabs.length < 2 || !state.tabs.some(tab => tab.id === id)) return false;
  return !split.other || (groupOfTab(split, id, state.active) === split.left && groupOf(split, state, split.left).length > 1);
}

/**
 * 标签右键的「向右分屏」（用户 2026-12-28：「把被右键的标签页向右分屏，左边的就是这个被右键的左边的页面变成左屏，左边没有就右边，就近」）：
 * 标签 id 到右边那一栏、是焦点；左边那一栏显示标签条上离它最近的一个（nearestIn），别的标签照旧的顺序留在左边。
 * 显示着的那一个不重载：它的页面留在自己的槽里，换到右边，左边另开旁边的那一个。做不了（canSplitRight）时 false
 */
export async function splitTabRight(id: string): Promise<boolean> {
  if (!canSplitRight(id)) return false;
  const split = splitStore.get();
  const { tabs, active } = docTabs.store.get();
  const tab = tabs.find(item => item.id === id)!;
  const strip = split.other ? groupOf(split, docTabs.store.get(), split.left) : tabs.map(item => item.id);
  const beside = nearestIn(strip, id)!;
  if (!split.other && id === active) {
    const pane = otherSlot(split.focus);
    splitStore.set({ focus: split.focus, other: besideOther(pane, beside, strip.filter(each => each !== id)), left: pane, ratio: DEFAULT_RATIO, folded: false });
    return true;
  }
  const going = split.other ? moveTabAcross(id) : openToSide(tab.target);
  // 分屏的状态已经换好（那两个在第一次等待之前写）：左边原来显示的不是旁边的那一个时，换成它
  const { other } = splitStore.get();
  if (other && other.tab !== beside) void showBeside(other, beside);
  return going;
}

/** 另一栏 pane 显示标签 id、它那一组是 group 时的样子 */
function besideOther(pane: PaneId, id: string, group: readonly string[]): OtherPane {
  const tab = docTabs.store.get().tabs.find(item => item.id === id)!;
  return { pane, tab: id, target: copyTarget(tab.target), ...(group.length > 1 ? { tabs: group } : {}) };
}

/**
 * 另一栏（不是焦点的那一栏）已经换成显示别的标签了（splitStore 先写）：原来显示的 was 照常离开：先记下读者在哪里（view，换之前读的），
 * 请它的页面交出还在等的修改（报告区等它回答了才换上新的一页），回执记在它的标签上
 */
async function leaveBehind(was: OtherPane, view: unknown) {
  const key = was.target.kind === 'document' || was.target.kind === 'page' ? tabKey(was.target) : null;
  if (key && view) leftPage(key, view);
  const receipt = await leaveReport(undefined, { pane: was.pane });
  if (key && shownIn(splitStore.get(), was.pane)?.key !== key) docTabs.noteLeft(key, receipt.outcome);
}
/** 另一栏 was 换成显示它那一组里的标签 id */
function showBeside(was: OtherPane, id: string) {
  const view = viewIn(was.pane);
  splitStore.set(state => (state.other ? { ...state, other: besideOther(was.pane, id, was.tabs ?? [was.tab, id]) } : state));
  return leaveBehind(was, view);
}

/**
 * 标签 id 从它那一栏到另一栏去（拖到另一栏的标签条上，用户 2026-12-28：「把标签页拖动到另一个屏，然后松开，就变成了单屏多标签页」），在那里显示、是焦点；
 * before：放到那一栏的哪个标签前面（null 是最后；不给就照窗口里标签的顺序）。单栏、没有它时 false。
 * - 它正显示着、那一栏还有别的标签：它的页面留在自己的槽里，两个槽左右对调（栏宽不变），所以不重载，正打着的字、冲突卡片、工作簿没存的改动都在原处；
 *   原来那一侧显示旁边的标签（nearestIn），要去的那一栏显示着的页面照常离开；
 * - 它没显示着：在那一栏打开它（openInPane，和点那一栏的标签一样），原来那一栏显示的不变；
 * - 它是那一栏唯一的一个：分屏结束，它占满（要去的那一栏照常离开：closeSide），所有标签在一条上
 */
export async function moveTabAcross(id: string, { before }: { before?: string | null } = {}): Promise<boolean> {
  const { other } = splitStore.get();
  const state = docTabs.store.get();
  const tab = state.tabs.find(item => item.id === id);
  if (!other || !tab || !state.active) return false;
  const from = groupOfTab(splitStore.get(), id, state.active);
  const to = otherSlot(from);
  const place = () => { if (before !== undefined) docTabs.move(id, before); };
  if (paneOfTab(splitStore.get(), id, state.active) !== from) {
    const going = openInPane(copyTarget(tab.target), to, { intent: 'new' });
    place();
    return going;
  }
  if (from !== splitStore.get().focus && !focusPane(from)) return false;
  keysTo(from);
  const split = splitStore.get();
  const mine = groupOf(split, docTabs.store.get(), from);
  const beside = nearestIn(mine, id);
  if (!beside || !split.other) {
    place();
    return closeSide(to);
  }
  const was = split.other;
  const view = viewIn(to);
  // 要去的那一栏的页面换到了另一侧、正在离开：这一会儿不画它（自己到时就好，没有要收的）
  if (!split.folded) paneFrame(to)?.animate?.([{ opacity: 0 }, { opacity: 0 }], { duration: LEAVING_UNSEEN });
  splitStore.set({ ...split, other: besideOther(to, beside, mine.filter(each => each !== id)), left: otherSlot(split.left) });
  place();
  await leaveBehind(was, view);
  return true;
}
/** 换了侧、正在离开的页面最多不画多久（毫秒）：离开最多等 1.5 秒，新的一页画好就换下它 */
const LEAVING_UNSEEN = 1500;

/**
 * 没分屏时把 asked 开到 side 那一边（侧栏的一页拖到报告区的左边缘、右边缘，用户 2026-12-17 第 71 条；features/sidebar/splitDrop.ts）：
 * 右边就是 openToSide；左边是 openToSide 开出来以后左右对调（新开的那一栏在左边，原来的到右边），对调在 goTo 写分屏的同一刻做
 * （它在第一次等待之前写：开到旁边的那一栏没有页面要离开），所以界面只画一次、不先在右边闪一下，页面也不重载（左右只是 CSS order）。
 * 分屏时什么也不做、回 false（分屏时的拖放开在指针下的那一栏：openInPane）
 */
export async function openToSideAt(asked: TabTarget, side: 'left' | 'right'): Promise<boolean> {
  const before = splitStore.get();
  if (before.other) return false;
  const going = openToSide(asked);
  // 新开的一栏是焦点栏、原来那一栏在左：对调（等的时候才写分屏的那一种：同一个文件换视图要先交接，等它回来再对调）
  const put = () => {
    const now = splitStore.get();
    if (side === 'left' && now.other && now.other.pane === before.focus && now.focus !== before.focus && now.left === before.focus) splitStore.set(swapped(now));
  };
  put();
  const opened = await going;
  if (opened) put();
  return opened;
}

/**
 * 「在右侧打开」实际开在哪一边：单栏时右边（新开出来的栏在右）；分屏时开在不是焦点的那一栏（openToSide），它在左边时界面上说「在左侧打开」，不骗人
 */
export function toSide(): 'left' | 'right' {
  const { other, left } = splitStore.get();
  return other && other.pane === left ? 'left' : 'right';
}

/**
 * 「聚焦左侧、右侧」（桌面菜单「视图」的 Ctrl/⌘+1、Ctrl/⌘+2，页面转来的键）：side 那一栏成为焦点栏，键盘也跟过去（keysTo）；它已经是焦点栏时只把键盘给它。
 * 单栏时 false
 */
export function focusSide(side: 'left' | 'right'): boolean {
  const split = splitStore.get();
  if (!split.other) return false;
  const pane = side === 'left' ? split.left : otherSlot(split.left);
  if (pane !== split.focus && !focusPane(pane)) return false;
  keysTo(pane);
  return true;
}

/** 「交换两侧」：左右对调（页面不重载），比例换成 1 − 原来的；单栏时 false */
export function swapSides(): boolean {
  if (!isSplit(splitStore.get())) return false;
  splitStore.set(swapped);
  return true;
}

/** 左栏占报告区的比例换成 ratio（分隔线拖动、双击、菜单）：width 给了时照它夹在每栏至少 PANE_MIN 以内；单栏时不变 */
export function setRatio(ratio: number, width = Number.NaN) {
  splitStore.set(state => {
    if (!state.other) return state;
    const next = clampRatio(ratio, width);
    return next === state.ratio ? state : { ...state, ratio: next };
  });
}

/** 那一栏显示着的页面，读者在哪里（和 ReportView 离开一页时读的一样：编辑页的 viewNow，别的按窗口顶上的元素）；读不到时 null。移到另一个窗口时也读它（state/windowHandoff.ts） */
export function viewIn(pane: PaneId): unknown {
  try {
    const win = paneFrame(pane)?.contentWindow as (Window & { __galleryViewNow?: () => unknown }) | null | undefined;
    if (!win || win.document.URL === 'about:blank') return null;
    return win.__galleryViewNow?.() ?? placeIn(win);
  } catch {
    return null;
  }
}

/** 那一栏显示的：标签的 id 和报告区的键（自定义页、文档）；没有页面的（扩展的网页、信息页）键是 null */
function shownIn(split: SplitState, pane: PaneId): { tab: string; key: string | null } | null {
  const focused = pane === split.focus;
  if (!focused && split.other?.pane !== pane) return null;
  const tab = focused ? docTabs.store.get().active : split.other!.tab;
  const target = focused ? navStore.get().current : split.other!.target;
  if (!tab || !target) return null;
  return { tab, key: target.kind === 'document' || target.kind === 'page' ? tabKey(target) : null };
}

/** 单个文件的文档与源码共用一个标签。按视图找源码槽，跟左右位置、焦点无关。 */
export function pairedSourcePane(): PaneId | null {
  const { focus, other } = splitStore.get();
  const current = navStore.get().current;
  if (!other || other.tab !== tabsStore.get().active || current?.kind !== 'document' || other.target.kind !== 'document'
    || identityOf(current) !== identityOf(other.target) || Boolean(current.face) === Boolean(other.target.face)) return null;
  return current.face ? focus : other.pane;
}

/** 正在关的那一侧（等它的页面回答）：同一侧不关两次 */
let closingSide: PaneId | null = null;

/**
 * 「关闭这一侧」：pane 那一栏的页面照常离开（先记下读者在哪里：recall.ts；leaveReport 的 pane：把还在等的修改交出来，最多等 1.5 秒，
 * 回答了才拆掉它），它的标签留在标签条上、回执记在标签上（noteLeft），剩下的那一栏占满。关的是焦点栏时，先把焦点换到另一栏
 * （current、活动标签先换，ensureCurrent 看到的一直是打开着的），键盘也给那一栏（keysTo：接着打字落在它的光标上）。等它回答的时候它不接操作（inert，
 * 和换走一页时一样：之后打的字不在它交出来的里面）。单栏、没有这一栏时 false。等的时候另一栏的标签关了、分屏已经收了的，或那一栏又打开了别的
 * （「在右侧打开」），照现在的来：要关的那一页已经不在了，算关了（true），新打开的留着
 */
export async function closeSide(pane: PaneId): Promise<boolean> {
  const shown = shownIn(splitStore.get(), pane);
  if (!shown || !splitStore.get().other || closingSide) return false;
  closingSide = pane;
  const rest = otherSlot(pane);
  const frame = paneFrame(pane);
  try {
    const paired = pane === pairedSourcePane();
    const view = shown.key ? viewIn(pane) : null;
    if (pane === splitStore.get().focus && !focusPane(rest)) return false;
    if (paired) {
      // 交接时源码还在，能把刚打的字交给原文。失败时不拆页，回到能处理冲突的源码。
      const released = await sourceReleased(pane);
      if (pairedSourcePane() !== pane || shownIn(splitStore.get(), pane)?.key !== shown.key) return false;
      if (!released) {
        if (focusPane(pane)) keysTo(pane);
        return false;
      }
    }
    if (shown.key && view) leftPage(shown.key, view);
    const leaving = leaveReport(undefined, { pane });
    keysTo(rest);
    if (frame) frame.inert = true;
    const receipt = await leaving;
    if (!splitStore.get().other || shownIn(splitStore.get(), pane)?.tab !== shown.tab) return true;
    // 等的时候读者点回了这一栏：它又是焦点栏，照样收起，焦点留在另一栏
    if (pane === splitStore.get().focus) {
      if (!focusPane(rest)) return false;
      keysTo(rest);
    }
    splitStore.set(collapsed(splitStore.get()));
    if (shown.key) docTabs.noteLeft(shown.key, receipt.outcome);
    return true;
  } finally {
    closingSide = null;
    if (frame?.isConnected && paneFrame(pane) === frame && splitStore.get().other) frame.inert = false; // 没关成：它照常能用
  }
}

/** 「取消分屏」：关闭不是焦点的那一侧（焦点栏占满）；单栏时 false */
export function unsplit(): Promise<boolean> {
  const { other } = splitStore.get();
  return other ? closeSide(other.pane) : Promise.resolve(false);
}

/** 另一栏显示着的是 shows 说的（它的条目、自定义页）时是那一栏；单栏、不是它时 null */
export function paneBeside(shows: (target: TabTarget) => boolean): PaneId | null {
  const { other } = splitStore.get();
  return other && shows(other.target) ? other.pane : null;
}

/**
 * 另一栏显示着的是 shows 说的（paneBeside）时，它的页面照常离开（leaveReport 的 pane：交出还在等的修改，最多等 1.5 秒）；单栏、不是它时马上回。
 * 移走、删除一个文件，从侧栏移除它，重新载入窗口之前用（workspace/commands.ts）：那里只问焦点栏显示着的，另一栏的也有还没写进文件的字。
 * 转换格式、撤销转换用 savedIn（先存完，存不进不转），不用它：离开从不拒绝，保存慢过 1.5 秒时字不在转换出的文件里
 */
export async function leaveBeside(shows: (target: TabTarget) => boolean): Promise<void> {
  const pane = paneBeside(shows);
  if (pane) await leaveReport(undefined, { pane });
}

// 标签变了（关了、换了条目、换了视图）：照内核核对分屏（另一栏的标签不见了就收成单栏，它的目标跟着它的标签走）。
// 另一栏的标签换了键（TB7，state/tabFiles.ts：文件移到了别的文件夹，followTab）：那一栏换成新键的页面，和焦点栏一样，原来的照常离开
// （先记下读者在哪里，leaveReport 的 pane；报告区等它回答了才换上：ReportView swapWhenLeft）。先写 splitStore 再记位置：记位置会改标签，
// 又回到这里，这时分屏已经是新的，不会再来一次
tabsStore.subscribe(() => {
  const now = splitStore.get();
  if (!now.other) return;
  const next = reconcile(now, tabsStore.get());
  // 焦点栏离开了两栏同一个标签（SV6：它在焦点栏里打开了别的）：标签的视图换成另一栏显示的那一种（reconcile 已经让另一栏照旧显示它自己的）
  if (next.other && next.other.tab !== tabsStore.get().active) docTabs.showAs(next.other.tab, next.other.target);
  if (next === now) return;
  splitStore.set(next);
  const before = now.other.target;
  const after = next.other?.target;
  if (!after || (before.kind !== 'document' && before.kind !== 'page') || tabKey(before) === tabKey(after)) return;
  const view = viewIn(now.other.pane);
  if (view) leftPage(tabKey(before), view);
  void leaveReport(undefined, { pane: now.other.pane });
});

// 开发时（Vite 的开发服务，场景也用它）：控制台和测试里手动分屏
if (import.meta.env.DEV) (window as Window & { __gallerySplit?: unknown }).__gallerySplit = { openToSide, openToSideAt, openToRight, splitTabRight, moveTabAcross, focusPane, focusSide, toSide, swapSides, setRatio, closeSide, unsplit, store: splitStore };

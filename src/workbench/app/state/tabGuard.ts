import { choose } from '../components/Dialog';
import { toast } from '../components/Toast';
import { createStore } from '../lib/store';
import { CLOSE_WITHIN, closeCaseOf, closeReport, worseVerdict } from '../session/guard';
import { groupOf, panesOfTab, splitStore, type PaneId } from './split';
import { docTabs, sameTarget, type Tab } from './tabs';
import { t } from '../../../shared/i18n/index.mjs';

/**
 * 关标签不丢字（docs/workbench.md「Closing a tab」；计划 TB5）：
 * - 关的是活动标签：照桌面版关窗口的判断（session/guard.ts closeReport：请页面交出还在等的修改，等它们写进文件，最多 5 秒），
 *   都写进文件了（或者都留在这台电脑上：崩溃缓冲、纯文本页留下的字、卡片上的字）就关，换到旁边的标签；
 *   有字既没写进文件、也没留在这台电脑上（lost），或页面说不准（silent：没及时回答、发出去的还没回音），先问一句「仍然关闭」「取消」，
 *   和关窗口同一段话、同一个测试钩子（外壳的 galleryDesktop.confirmClose 用主进程的对话框：desktop/main/close.cjs；
 *   外壳没有它时用工作台自己的对话框，字一样）。「取消」：标签和页面都留着，字还在页面上。
 *   问的时候不说提示条（closeReport 的 quiet）：真关的时候 goTo 的 leaveReport 再问一次、照常说（纯文本页存不下的字给「下载成文件」）。
 * - 关的不是活动标签：它的页面早已离开（切走时 leaveReport 交过，回执记在标签上：state/tabs.ts noteLeft），直接关，
 *   不碰它留在浏览器里的东西（编辑页的崩溃缓冲、纯文本页留下的字：下次打开这个文件时照常写回）。
 * - 关掉的标签还有字只在这台电脑上（stored）或在卡片上（held）时，提示条说一句，带「重新打开」（在新标签页里打开它，留下的字就写回、卡片就出来）。
 * - 分屏时（docs/workbench.md「Split view」）：关的标签显示在哪一栏，就问哪一栏的页面（closeReport 的 pane；同一个标签两栏都显示时两栏都问，取更坏的：
 *   guard.ts worseVerdict），判断、问读者和活动标签一样；确认了，它所在的那一栏先收起（closeSide，state/splitNav.ts：那一栏的页面照常离开、回执记在标签上，
 *   另一栏占满成了单栏），再拿掉它，不换到旁边的标签。哪一栏都没显示它：照旧直接关。
 * - 等页面回答、等读者回答的时候，这个标签换成了别的文档（侧栏单击、页面里的链接、后退前进：replace 落在活动标签上，就是正在关的这一个），
 *   这次关作罢：读者刚打开的留在标签里，标签马上画回来（× 能再点，再关是新的一次）；旧页面照 replace 离开（goTo 的 leaveReport 照常说）。
 * 切标签照旧不问（「离开不问」：navigation.ts goTo），回执记在离开的标签上（标签条上的点）。
 * 不 import navigation.ts、splitNav.ts（它们 import 这里）：换标签、收起一栏、重新打开由 navigation.ts 传进来。
 */

/** 关窗口的那几种情形和它的读法（close.cjs closeCase）：在 session/guard.ts（关窗口时几栏的判断合成一个也照它），这里照旧导出 */
export { closeCaseOf, type CloseCase } from '../session/guard';

/** 正在关的标签（等页面回答、等读者回答的那几秒）：标签条把它画淡，再点 × 不再关一次（closing 里是各自那一次关：只有它能画回来） */
export const closingStore = createStore<ReadonlySet<string>>(new Set());
const mark = (id: string, on: boolean) => closingStore.set(state => {
  if (state.has(id) === on) return state;
  const next = new Set(state);
  if (on) next.add(id);
  else next.delete(id);
  return next;
});

/** 正在关的标签各自是哪一次 closeGuarded：关作罢、换成别的文档时画回来的是自己那一次，不碰之后又开始的另一次 */
const closing = new Map<string, object>();
function hold(id: string): object {
  const token = {};
  closing.set(id, token);
  mark(id, true);
  return token;
}
function release(id: string, token: object) {
  if (closing.get(id) !== token) return;
  closing.delete(id);
  mark(id, false);
}

/** 外壳（桌面版的 preload）：确认框用主进程的那个，和关窗口同一段话、同一个测试钩子（GALLERY_DESKTOP_TEST_CONFIRM） */
interface Shell { confirmClose?: (which: string) => Promise<unknown> }

/**
 * 问读者要不要关掉 which（lost：有字哪里都没存住；silent：说不准）的标签：「仍然关闭」true，「取消」false。
 * 外壳有 confirmClose 就用它（主进程的对话框）；没有（比工作台旧的桌面版、浏览器版：用户 2026-12-17 第 47 条，网页版的标签也走这里）或它出了错，用工作台自己的对话框，字一样
 */
export async function confirmClose(which: 'lost' | 'silent'): Promise<boolean> {
  const api = (window as Window & { galleryDesktop?: Shell }).galleryDesktop;
  if (api && typeof api === 'object' && typeof api.confirmClose === 'function') {
    try {
      return (await api.confirmClose(which)) === true;
    } catch { /* 外壳没接住：用工作台自己的 */ }
  }
  const message = which === 'lost'
    ? t('刚改的字还没写进文件，也没有存在这台电脑上。现在关掉，它们就丢了；取消以后可以先把它们复制或下载下来。')
    : t('页面没有及时回答，或者刚发出去的修改还没有回音：可能还有刚改的字没写进文件。');
  const answer = await choose({
    title: t('还有修改没存进文件'),
    message,
    actions: [{ id: 'cancel', label: t('取消') }, { id: 'close', label: t('仍然关闭'), primary: true, danger: true }],
    cancelId: 'cancel',
  });
  return answer === 'close';
}

/** 关掉的标签 tab 离开时的回执是 left：只在这台电脑上的、在卡片上的，提示条说一句，带「重新打开」 */
function tellClosed(tab: Tab, left: Tab['left'], reopen: (tab: Tab) => void) {
  if (left !== 'stored' && left !== 'held') return;
  const name = tab.title || t('这个标签页');
  const message = left === 'stored'
    ? t('「{0}」还有修改没写进文件，留在这台电脑上，下次打开时写回。', name)
    : t('「{0}」有冲突待处理，卡片上的字留在这台电脑上，下次打开时还在。', name);
  toast(message, { action: t('重新打开'), onAction: () => reopen(tab), duration: 12000 });
}

/** 关掉活动的标签 id 时换到的：两栏并排时焦点栏自己的标签里它右边的，没有时左边的（split.ts groupOf）；别的时候照 docTabs.neighbor */
function neighborIn(id: string) {
  const split = splitStore.get();
  if (!split.other || split.folded) return docTabs.neighbor(id);
  const state = docTabs.store.get();
  const mine = groupOf(split, state, split.focus);
  const at = mine.indexOf(id);
  const next = at < 0 ? null : mine[at + 1] ?? mine[at - 1] ?? null;
  return next ? state.tabs.find(tab => tab.id === next) ?? null : docTabs.neighbor(id);
}

/**
 * 关掉标签 id（标签条的 ×、中键、Delete，桌面版的 Ctrl/⌘+W：navigation.ts closeTab）。switchTo 换到另一个标签（navigation.ts switchTab），
 * reopen 在新标签页里再打开一个关掉的标签。只剩一个标签、没有这个标签、它正在关时 false（窗口至少留一个标签：单标签时关的是窗口）。
 * 关的是显示着的（活动的，分屏时另一栏的也是）：问它所在的那一栏（或两栏）的页面（closeReport，不说提示条，最多等 within 毫秒），该问读者的问
 * （confirmClose），「取消」时 false；等的时候读者换到了别的标签，它就是一个没显示着的标签，照下面关；这个标签换成了别的文档（看 target：同一个文件换了视图、
 * 换了键也算），作罢、马上画回来、false。分屏时（closeSide 给了时）它所在的那一栏只有它这一个标签（第 88 条起每栏自己的标签，split.ts groupOf）就收起那一栏；
 * 那一栏还有别的标签时不收，换到那一栏里它旁边的标签（和单栏一样：右边的，没有时左边的）。关的没显示着：直接关。关掉了 true
 */
export async function closeGuarded(id: string, { switchTo, reopen, closeSide, within = CLOSE_WITHIN }: {
  switchTo: (id: string) => Promise<boolean>;
  reopen: (tab: Tab) => void;
  closeSide?: (pane: PaneId) => Promise<boolean>;
  within?: number;
}): Promise<boolean> {
  const { tabs } = docTabs.store.get();
  const tab = tabs.find(item => item.id === id);
  if (!tab || tabs.length < 2 || closing.has(id)) return false;
  /** 现在显示着它的栏（单栏时是活动标签的那一栏；分屏时另一栏的标签也算） */
  const shownIn = () => panesOfTab(splitStore.get(), id, docTabs.store.get().active);
  if (!shownIn().length) {
    docTabs.close(id);
    tellClosed(tab, tab.left, reopen);
    return true;
  }
  const token = hold(id);
  // 等的时候这个标签换成了别的文档：页面的回答、读者的回答说的都是之前那一页，这次关作罢（换回原来的文档也是：显示着的是另一个页面）
  let replaced = false;
  const watch = () => {
    const now = docTabs.store.get().tabs.find(item => item.id === id);
    if (replaced || !now || sameTarget(now.target, tab.target)) return;
    replaced = true;
    release(id, token);
  };
  const stop = docTabs.store.subscribe(watch);
  try {
    const verdicts = await Promise.all(shownIn().map(pane => closeReport(within, { quiet: true, pane })));
    const verdict = verdicts.length === 1 ? verdicts[0] : worseVerdict(verdicts);
    if (replaced) return false;
    if (shownIn().length) {
      const which = closeCaseOf(verdict);
      if ((which === 'lost' || which === 'silent') && !(await confirmClose(which))) return false;
      if (replaced) return false;
    }
    // 问读者的时候它可能换走了、关掉了别的标签
    if (!docTabs.store.get().tabs.some(item => item.id === id) || docTabs.store.get().tabs.length < 2) return false;
    // 分屏：它所在的那一栏只有它一个标签时收起（那一栏的页面照常离开，另一栏占满）；两栏都显示它时先收起另一栏，再照单栏换到旁边的标签。
    // 那一栏还有别的标签（每栏自己的标签，第 88 条）：不收，下面换到那一栏里它旁边的（navigation.ts closeTab 已经把焦点给了那一栏）
    if (closeSide && splitStore.get().other) {
      const split = splitStore.get();
      const panes = shownIn();
      const side = panes.length > 1 ? split.other!.pane : panes[0];
      const alone = side ? split.folded || panes.length > 1 || groupOf(split, docTabs.store.get(), side).length < 2 : false;
      if (side && alone && (!(await closeSide(side)) || replaced)) return false;
    }
    const now = docTabs.store.get();
    if (!now.tabs.some(item => item.id === id) || now.tabs.length < 2) return false;
    if (now.active === id) {
      const next = neighborIn(id);
      // 换过去时显示着的这一页照常离开（goTo 的 leaveReport：再问一次，照常说提示条，回执记在这个标签上：noteLeft）
      // 换过去的时候读者又点回了它（它又是活动的、显示着它的页面）：不关
      if (!next || !(await switchTo(next.id)) || replaced || docTabs.store.get().active === id) return false;
    }
    const left = docTabs.store.get().tabs.find(item => item.id === id)?.left;
    docTabs.close(id);
    tellClosed(tab, left, reopen);
    return true;
  } finally {
    stop();
    release(id, token);
  }
}

import { uid } from '../lib/util';
import { editToken } from '../workspace/api';
import { isSplit, splitStore } from '../state/split';
import { focusedPane, PANE_IDS, paneState, paneStore, type PaneId, type SessionState } from './panes';

/**
 * 这个工作台标签页打开着什么，报给本机的服务（gallery status，规格见 src/shared/presence.mjs，docs/workbench.md「Status」）：
 * 打开的文档或自定义页、它的标题、保存到哪一步（会话 state 里的标志）、有几条批注、光标所在的块和选中的字（报告页经会话的 focus 说的），
 * 以及这个标签页是不是正显示着、窗口有没有焦点。
 * 变了才报（防抖 300 毫秒），没变也每 20 秒报一次（心跳；服务 90 秒没听到就当它关了），标签页关掉时报一次 gone。
 * 服务把它们只放在内存里。报不上去（服务停了、令牌换了又失败）就算了：这是给 Agent 看的，读者不会看到任何提示。
 *
 * 分屏（SV8，docs/workbench.md「Split view」）：每一栏一条。名字跟着槽走（槽 a 是这个标签页的名字，槽 b 是它后面加一个 r），不跟着焦点走：
 * 切焦点时两条的 entry 都不变，服务按“最后用的”排的先后才只动刚点进去的那一栏（跟着焦点改名的话两条都像是刚换了文档）。
 * 分屏时两条都带 pane（"left" 或 "right"：这一栏在左还是在右），另一栏（不是焦点的那一栏）的还带 aside: true；focused 只给焦点栏
 * （窗口有焦点时），另一栏的 visible 在报告区太窄、只显示焦点栏（folded）时是假。单栏时和原来一样，没有 pane、aside。
 */

const TAB = 'w' + uid() + uid();
const DEBOUNCE = 300;
const HEARTBEAT = 20000;
// 一栏的名字最长 40 个字符（src/shared/presence.mjs 的 TAB）
const MAX_NAME = 40;

/** 一栏的报告的名字（tab）：槽 a 是这个标签页的名字，槽 b 加一个 r（太长时先去掉一个字符） */
export const presenceName = (pane: PaneId, tab: string = TAB) => (pane === 'a' ? tab : `${tab.length >= MAX_NAME ? tab.slice(0, MAX_NAME - 1) : tab}r`);

let started = false;
// 每一栏上次报的（不含 touched）；空串是没报，或报过 gone
const last: Record<PaneId, string> = { a: '', b: '' };
let timer = 0;
// 读者刚在这一栏里做了什么的（报的时候带 touched，服务把它当成最后用的）
const touching = new Set<PaneId>();

const route = '/__gallery/workspace/presence';

/** 这一栏现在要报的：连着的会话（文档或自定义页），其余情况（没打开、正在载入、扩展的条目、单栏时不用的那个槽）不报 */
function reportOf(pane: PaneId, state: SessionState, touched: boolean): Record<string, unknown> | null {
  const entry = state.slug;
  if (!state.connected || !entry) return null;
  const page = entry.startsWith('@');
  const split = splitStore.get();
  const focus = focusedPane();
  const aside = isSplit(split) && pane !== focus;
  return {
    tab: presenceName(pane),
    entry,
    kind: page ? 'page' : 'document',
    title: state.title ?? '',
    visible: document.visibilityState === 'visible' && !(aside && split.folded),
    focused: !aside && document.hasFocus(),
    touched,
    flags: state.flags,
    notes: state.annotations ?? 0,
    caret: state.focus?.caret ?? null,
    selection: state.focus?.selection ?? null,
    ...(isSplit(split) ? { pane: split.left === pane ? 'left' : 'right' } : {}),
    ...(aside ? { aside: true } : {}),
  };
}

async function post(body: object, keepalive = false, retry = true): Promise<void> {
  const token = await editToken();
  const response = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token },
    body: JSON.stringify(body),
    keepalive,
  }).catch(() => null);
  const answer = await response?.json().catch(() => null);
  if (answer && answer.ok === false && answer.reason === 'token' && retry) {
    await editToken(true);
    return post(body, keepalive, false);
  }
}

/** 报一次：`force`（心跳）没变也报；每一栏一条，另一栏的先报、焦点栏的最后（服务按听到的先后排同一时刻用过的） */
function send(force = false) {
  timer = 0;
  const focus = focusedPane();
  for (const pane of [...PANE_IDS.filter(id => id !== focus), focus]) {
    const touched = touching.has(pane);
    touching.delete(pane);
    const body = reportOf(pane, paneState(pane), touched);
    if (!body) {
      // 这一栏什么都没开着了（换去了扩展的条目、文档载入失败、关了分屏的这一侧）：说一声，不让服务把它当成还开着
      if (last[pane]) void post({ tab: presenceName(pane), gone: true }).catch(() => {});
      last[pane] = '';
      continue;
    }
    const key = JSON.stringify({ ...body, touched: undefined });
    if (!force && key === last[pane]) continue;
    last[pane] = key;
    void post(body).catch(() => {});
  }
}

/** 过一会儿报；`touched`：读者刚在这一栏里做了什么 */
function soon(touched: PaneId | null = null) {
  if (touched) touching.add(touched);
  if (!timer) timer = window.setTimeout(() => send(), DEBOUNCE);
}

/** 开始报告（工作台启动时一次）；返回的函数停下它（测试用） */
export function startPresence(): () => void {
  if (started) return () => {};
  started = true;
  // “用过”（读者在这一栏里做了什么，决定哪个标签页、哪一栏是最后用的）：换去了另一份文档，光标或选区动了，有修改开始等着保存，
  // 焦点换到了这一栏。Agent 写了文件、页面因此重新显示、批注数变了都不算：后台标签页里的文档被 Agent 改了，它不因此成了“最后用的”
  const unsubscribes = PANE_IDS.map(pane => {
    let lastEntry: string | null = null;
    let lastFocus = '';
    let wasPending = false;
    return paneStore(pane).subscribe(() => {
      const now = paneState(pane);
      const entry = now.connected ? now.slug : null;
      let used = false;
      if (entry !== null) {
        if (entry !== lastEntry) { used = true; lastEntry = entry; lastFocus = ''; }
        const where = now.focus ? JSON.stringify(now.focus) : '';
        if (where && where !== lastFocus) { used = true; lastFocus = where; }
        const pending = Boolean(now.flags.pending || now.flags.saving);
        if (pending && !wasPending) used = true;
        wasPending = pending;
      }
      soon(used ? pane : null);
    });
  });
  // 分屏的样子变了（开了、关了、换了焦点、交换两侧、折叠）：每一栏的 pane、aside、visible、focused 跟着变；焦点换到的那一栏算用过
  let lastSplit = splitStore.get();
  const unsubscribeSplit = splitStore.subscribe(() => {
    const now = splitStore.get();
    const focusMoved = now.focus !== lastSplit.focus && isSplit(now);
    lastSplit = now;
    soon(focusMoved ? now.focus : null);
  });
  const visibility = () => soon(document.visibilityState === 'visible' ? focusedPane() : null);
  const focus = () => soon(focusedPane());
  const blur = () => soon();
  const gone = () => { for (const pane of PANE_IDS) void post({ tab: presenceName(pane), gone: true }, true).catch(() => {}); };
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('focus', focus);
  window.addEventListener('blur', blur);
  window.addEventListener('pagehide', gone);
  const beat = window.setInterval(() => send(true), HEARTBEAT);
  soon(focusedPane());
  return () => {
    started = false;
    for (const off of unsubscribes) off();
    unsubscribeSplit();
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('focus', focus);
    window.removeEventListener('blur', blur);
    window.removeEventListener('pagehide', gone);
    clearInterval(beat);
    clearTimeout(timer);
    timer = 0;
    touching.clear();
    last.a = '';
    last.b = '';
  };
}

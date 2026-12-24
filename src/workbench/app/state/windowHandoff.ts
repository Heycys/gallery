import { t } from '../../../shared/i18n/index.mjs';
import { fileOfEntry } from '../../../shared/project-id.mjs';
import { NEW_KEYS } from '../../../shared/renamed-storage.mjs';
import { toast } from '../components/Toast';
import { keepEarly } from '../early/taken';
import { createStore } from '../lib/store';
import { CLOSE_WITHIN, downloadWords, handOver } from '../session/guard';
import { PANE_IDS, paneState } from '../session/panes';
import type { SaveReceipt } from '../session/protocol';
import { workspaceStore } from '../workspace/store';
import { handResult, moveWords } from './doc-sessions';
import { closeTab, hashOf, navStore, tabGone } from './navigation';
import { leftPage } from './recall';
import { panesOfTab, splitStore } from './split';
import { viewIn } from './splitNav';
import { docTabs, identityOf, keyEntry, tabKey, targetOf, titleOf, viewOf, type Tab, type TabTarget, type TabView } from './tabs';

/**
 * 把一个标签移到另一个窗口（0.5.2 窗口方案 2.1，docs/workbench.md「Moving a tab to another window」；规格 03 §4「跨窗口交接只传明确的编辑状态」）：
 * 读者的字一个不丢，原标签在新窗口确认接管以后才关；取消、目标没开成、交不出时原标签和字都留在原处。拖出标签、小窗口的返回箭头、
 * 标签右键的「在新窗口中打开」都调 moveToWindow（后两样在别的分支），桌面版、浏览器版一套。
 *
 * 源窗口（moveToWindow）：
 * 1. 先交接（session/guard.ts handOver，和换视图同一个严格的离开：请显示着这个文件的页面交出还在等的修改、等它写进文件、拿到版本）。
 *    只有 edit（字都在文件里，回执说了版本）才往下走；read（有字只在这台电脑上，或页面说不出版本）和 stay（卡片、没及时回答、哪里都没存住）
 *    都不移，提示条照 doc-sessions.ts moveWords 说为什么，标签留着、页面照常能编辑。不显示着的标签：它的页面早已离开，离开时的回执记在标签上
 *    （tabs.ts noteLeft）：只在这台电脑上（stored）、在卡片上（held）的同样不移，哪里都没存住的（unstored，离开时已经给过「下载成文件」）照移。
 *    这里只走“源窗口先存完”这一条（规格里的前一种），不做跨窗口搬崩溃缓冲（缓冲按页面的 TAB 分槽，搬要新协议）。
 * 2. 写一条交接记录进 localStorage（gallery-workbench:handoff:<id>，同源的窗口、浏览器标签页都看得到）：哪一个（target）、标题、读者在哪里
 *    （那一栏页面的位置：滚动、顶上的元素、光标所在的块和偏移；没显示着的用标签记着的），60 秒过期；地址是工作台的地址带 ?handoff=<id>，
 *    # 后面照旧是那一个（navigation.ts hashOf，带视图），交给 open（外壳新开窗口、外壳的主窗口、浏览器的新标签页）。
 * 3. 等新窗口在 BroadcastChannel（gallery-window-handoff）上说 hello（读到了记录），再等它说 taken（那一页连上了）：taken 以后才
 *    关原标签（navigation.ts closeTab：还在等的再问一次 prepare-close，交接以后又打的字存不进时照旧问读者；等的时候这个标签换成了别的文件
 *    就不关）；open 说没开出去、HELLO_WITHIN 内
 *    没有 hello（浏览器拦了弹窗）、TAKEN_WITHIN 内没有 taken、说 failed（文件没了、打不开）时标签留着，提示条说一句。超时以后才来的 taken 不理
 *    （两个窗口都开着这一份，和以前的「在新窗口中打开」一样，不丢东西）。
 * 交接以后、taken 以前源页面照常能编辑（不锁）：那些字照常存进文件，新窗口的页面当作别人的写取进来。
 *
 * 新窗口（takeHandoff：main.tsx 在窗口刚载入时调，navigation.ts openAddress 在外壳把带 ?handoff= 的地址交给已经开着的窗口时调）：
 * 读记录（不在、过期、读不成、# 和记录里的不是同一个的都当没有，照常打开地址），马上说 hello、删记录、从地址上去掉 ?handoff=
 * （# 不动：外壳的会话按 # 记，重新载入不会再交一次）；位置交给 recall.ts（leftPage：地址照常打开时页面放回原处，光标随焦点回来，
 * ReportView focusBack）；等这一页连上（会话的键是它的文件）说 taken，打不开（找不到、TabMissing、等到 TAKEN_WITHIN）说 failed。
 * 记录、地址参数都是新加的：比工作台旧的窗口不认 ?handoff=，照常打开 #（原标签留着，不丢东西）。
 */

/** 交接记录在 localStorage 里的键（后面接 id） */
export const RECORD_PREFIX = NEW_KEYS.handoff;
/** 两个窗口说话的频道（BroadcastChannel 的名字，不是存储的键：不在 renamed-storage.mjs 的表里，和 workspace/api.ts 的 gallery-workspace-events 一样） */
export const CHANNEL = 'gallery-window-handoff';
/** 记录的版本 */
export const RECORD_VERSION = 1;
/**
 * 几个时限（毫秒）：record 记录多久过期；hello 开出去以后多久内要听到新窗口说读到了记录（浏览器拦了弹窗只能这样看出来）；
 * taken 说了 hello 以后多久内要接管（1 MB 的 Markdown 进编辑要 6 秒多）。单元测试改小它们
 */
export const HANDOFF_TIMES = { record: 60000, hello: 8000, taken: 30000 };

/** id 的样子：16 个以上的 base32 字（小写） */
const ID = /^[a-z2-7]{16,64}$/;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
/** 记录里 # 后面的字最长几个（文档的条目、文件的路径编码以后） */
const MOST_HASH = 4096;
const CONTROL = /[\u0000-\u001f\u007f]/;

/** 交接记录：v、id、写的时刻 at、地址 # 后面的字 hash（新窗口比它，不比工作台算的：新窗口刚载入时列表还没读到）、target、标题、读者在哪里、交接回执的版本 */
export interface HandoffRecord {
  v: number;
  id: string;
  at: number;
  hash: string;
  target: TabTarget;
  title: string;
  view: TabView | null;
  version: string | null;
}

/** 两个窗口之间的话：新窗口读到了记录（hello）、接管了（taken）、没接管成（failed，why：missing 文件不在或打不开、timeout 等不到、error） */
export interface HandoffMessage { type: 'hello' | 'taken' | 'failed'; id: string; why?: string }

/** 一个新的 id：20 个随机的 base32 字 */
export function newHandoffId(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => ALPHABET[byte & 31]).join('');
}

/** 地址的查询部分（location.search、URL 的 search）里的交接 id；没有、样子不对时 null */
export function handoffIdOf(search: string): string | null {
  let value: string | null = null;
  try { value = new URLSearchParams(search).get('handoff'); } catch { return null; }
  return value && ID.test(value) ? value : null;
}

/** # 后面的字解码以后的样子（读不成的照原样）：比较新窗口的地址和记录用 */
const decoded = (hash: string) => {
  const bare = hash.startsWith('#') ? hash.slice(1) : hash;
  try { return decodeURIComponent(bare); } catch { return bare; }
};

/**
 * 读进来的一条记录（谁都可能写坏）：样子对、id 是这一个、没过期（now − at 在 0..record 以内，时钟往回拨了一点也认）时规范化的记录，别的 null。
 * hash 照写的样子留着（源窗口写的已经解码过一次）：这里再解码一次的话，名字里本来就有 %41 这种字的文件（文件的信息页，fileHash 编码了路径）
 * 和新窗口的地址对不上（0.5.2 win-handoff 的评审记的；tab-drag-out 让「全部文件」的文件也能移时改的）
 */
export function recordOf(raw: unknown, id: string, now = Date.now()): HandoffRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.v !== RECORD_VERSION || value.id !== id || !ID.test(id)) return null;
  const at = value.at;
  if (typeof at !== 'number' || !Number.isFinite(at) || now - at > HANDOFF_TIMES.record || at - now > HANDOFF_TIMES.record) return null;
  const hash = value.hash;
  if (typeof hash !== 'string' || !hash || hash.length > MOST_HASH || CONTROL.test(hash)) return null;
  const target = targetOf(value.target);
  if (!target) return null;
  const version = typeof value.version === 'string' && value.version.length <= 200 ? value.version : null;
  return { v: RECORD_VERSION, id, at, hash: hash.startsWith('#') ? hash.slice(1) : hash, target, title: titleOf(value.title), view: viewOf(value.view), version };
}

/** localStorage（被禁用、读不到时 null） */
function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** 读 id 的那条记录（recordOf 检查过的）；没有、读不成、过期了 null */
export function readHandoff(id: string, now = Date.now()): HandoffRecord | null {
  const area = storage();
  if (!area) return null;
  try {
    const text = area.getItem(RECORD_PREFIX + id);
    return text ? recordOf(JSON.parse(text), id, now) : null;
  } catch {
    return null;
  }
}

/** 写一条记录；写不进（存储满了、被禁用）false */
export function writeHandoff(record: HandoffRecord): boolean {
  const area = storage();
  if (!area) return false;
  try {
    area.setItem(RECORD_PREFIX + record.id, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/** 删掉 id 的那条记录 */
export function dropHandoff(id: string) {
  try { storage()?.removeItem(RECORD_PREFIX + id); } catch { /* 读不到：随它 */ }
}

/** 清掉过期的、读不成的记录（窗口载入时：交接中途关掉的窗口留下的）；还在时限里的留着（别的窗口可能正要读） */
export function sweepHandoffs(now = Date.now()) {
  const area = storage();
  if (!area) return;
  const keys: string[] = [];
  try {
    for (let index = 0; index < area.length; index += 1) {
      const key = area.key(index);
      if (key?.startsWith(RECORD_PREFIX)) keys.push(key);
    }
  } catch { return; }
  for (const key of keys) {
    const id = key.slice(RECORD_PREFIX.length);
    let raw: unknown = null;
    try { raw = JSON.parse(area.getItem(key) ?? 'null'); } catch { raw = null; }
    if (!recordOf(raw, id, now)) dropHandoff(id);
  }
}

/** 地址 # 后面的字说的是不是记录里的那一个（解码以后同一串：记录就是源窗口照这个地址写的） */
export const sameHash = (hash: string, record: HandoffRecord) => decoded(hash) === record.hash;

/** 频道（BroadcastChannel；没有这个的浏览器 null） */
function channel(): BroadcastChannel | null {
  const Channel = (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel;
  if (typeof Channel !== 'function') return null;
  try { return new Channel(CHANNEL); } catch { return null; }
}

/** 外壳（桌面版的 preload）给的三样：新开一个主窗口、在主窗口里显示、关这个窗口（0.5.2 外壳的那一路加的；比工作台旧的外壳没有） */
interface Shell {
  openWindow?: (address: string, at?: { x: number; y: number }) => Promise<unknown>;
  toMainWindow?: (address: string) => Promise<unknown>;
  closeWindow?: () => void;
  readyWindow?: (address: string | null) => void;
}
const shell = (): Shell | null => {
  const api = (window as Window & { galleryDesktop?: Shell }).galleryDesktop;
  return api && typeof api === 'object' ? api : null;
};

/**
 * 打开目标窗口的办法：给它地址，回开没开出去（浏览器的新标签页带 noopener 总是回 true，被拦了看不出，靠 hello 等不到）。
 * where：目标在提示条里叫什么（新窗口、主窗口、新标签页）；again：没听到 hello 时提示条带「在新标签页打开」（浏览器版：点它是一次新的点击，
 * 有用户激活，window.open 不会再被拦）
 */
export type Opener = ((address: string) => Promise<boolean>) & { where?: string; again?: boolean };
const opener = (open: (address: string) => Promise<boolean>, where: string, again = false): Opener => Object.assign(open, { where, again });

/**
 * 桌面版的新窗口：外壳有 openWindow 时用它（主进程新开一个主窗口，不经 window.open，没有 opener，sessionStorage 是空的；point 是页面的
 * screenX、screenY，窗口放在那一点附近）；没有（外壳比工作台旧）退回 window.open，不带 noopener，和以前的「在新窗口中打开」一样
 */
export function openNewWindow(point?: { x: number; y: number }): Opener {
  return opener(async (address) => {
    const api = shell();
    if (typeof api?.openWindow === 'function') {
      try { return (await api.openWindow(address, point)) === true; } catch { return false; }
    }
    try { window.open(address, '_blank'); } catch { return false; }
    return true;
  }, t('新窗口'));
}

/** 浏览器的新标签页（带 noopener：新标签页从空的 sessionStorage 起，不复制这个标签页的） */
export function openBrowserTab(): Opener {
  return opener((address) => {
    try { window.open(address, '_blank', 'noopener'); } catch { return Promise.resolve(false); }
    return Promise.resolve(true);
  }, t('新标签页'), true);
}

/** 桌面版的主窗口（小窗口的返回箭头）：外壳的 toMainWindow；外壳没有它时 false */
export function openMainWindow(): Opener {
  return opener(async (address) => {
    const api = shell();
    if (typeof api?.toMainWindow !== 'function') return false;
    try { return (await api.toMainWindow(address)) === true; } catch { return false; }
  }, t('主窗口'));
}

/** 正在移走的标签（交接没完的那几秒）：标签条把它画成正在关的样子（TabBar.tsx，.closing、aria-busy），同一时间一个窗口只移一个 */
export const movingStore = createStore<string | null>(null);

export type MoveOutcome = 'moved' | 'kept' | 'refused';

const copyTarget = (target: TabTarget): TabTarget => ({ kind: target.kind, slug: target.slug, ...(target.kind === 'document' && target.face ? { face: target.face } : {}) });
/** 有会话的种类（报告区里有页面的：文档、自定义页）；扩展的条目、文件的信息页没有 */
const sessionKind = (target: TabTarget) => target.kind === 'document' || target.kind === 'page';
/** 会话的键（那一栏状态里的 slug）说的是不是 target 的文件：文件夹里的文档按文件 id（条目的前半段跨文件夹移动后会变），别的整条比 */
const showsTarget = (slug: string | null, target: TabTarget) => {
  if (!slug) return false;
  const key = keyEntry(tabKey(target));
  return (fileOfEntry(slug) ?? slug) === (fileOfEntry(key) ?? key);
};

/** 标签 id 现在显示在哪几栏（单栏时是活动标签的那一栏；分屏时另一栏的标签也算） */
const shownIn = (tabId: string) => panesOfTab(splitStore.get(), tabId, docTabs.store.get().active);

/** 标签 id 的页面读者在哪里：显示在某一栏时读那一栏的页面（编辑页的 viewNow 带光标的块和偏移），读不到、没显示着的用标签记着的 */
function viewNow(tab: Tab): TabView | null {
  const [pane] = shownIn(tab.id);
  const read = pane ? viewOf(viewIn(pane)) : null;
  return read ?? tab.view;
}

/** 交接的结果：能移（version 是回执说的版本），或不移（提示条要说的话，有能下载的字时带着） */
type Hand = { ok: true; version: string | null } | { ok: false; words: string; text: string | null; name: string };

/** 离开时的回执记在标签上的（tabs.ts noteLeft）读成回执：没显示着的标签不移时照它说 */
const leftReceipt = (left: NonNullable<Tab['left']>): SaveReceipt => ({ outcome: left, version: null, stored: left !== 'unstored', reason: '', text: null, name: null });

/** 交出标签 tab 的修改（第 1 步）：where 是目标叫什么，name 是这个标签叫什么 */
async function handIn(tab: Tab, where: string, name: string): Promise<Hand> {
  const target = tab.target;
  if (!sessionKind(target)) return { ok: true, version: null };
  const panes = shownIn(tab.id);
  if (!panes.length) {
    // 没显示着：它的页面早已离开（离开时交过），留在这台电脑上的、卡片上的还在这个窗口的浏览器里，不移
    if (tab.left === 'stored' || tab.left === 'held') return { ok: false, words: moveWords(leftReceipt(tab.left), tab.left === 'stored' ? 'read' : 'stay', where, name), text: null, name: '' };
    return { ok: true, version: null };
  }
  // 问的时候显示着它的页面在不在编辑（会话的 flags.editing；不编辑的页面没有编辑权可交，照 edit）
  const editing = panes.some(pane => paneState(pane).flags.editing !== false);
  const hand = await handOver(keyEntry(tabKey(target)), 'window', CLOSE_WITHIN);
  const result = handResult(hand.receipt, { editing, shown: hand.asked });
  const version = hand.receipt.version;
  if (result.grant === 'edit') return { ok: true, version: version === null || version === undefined ? null : String(version) };
  return { ok: false, words: moveWords(hand.receipt, result.grant, where, name), text: hand.receipt.text ?? null, name: hand.receipt.name ?? 'text.txt' };
}

/** 备着窗口的那一次交接：哪一个标签、先写下的记录（交不出、来不及时 null：窗口备着，文档不先载入） */
let readied: { tabId: string; record: HandoffRecord | null } | null = null;
/** 备窗口以前最多等标签交出修改多久（毫秒）：过了就只备窗口，文档等松手以后再载入 */
const READY_HAND = 150;

/**
 * 标签 tabId 看得出要移到新窗口了（拖到了窗口边、它的右键菜单开着）：外壳先在看不见的地方备一个主窗口，openNewWindow 用它
 * （0.5.4，docs/desktop.md「The main window made ready for a tab」：新开一个窗口要先起一个进程、载入工作台，一秒多）。
 * 先请标签交出还在等的修改（和真要移时同一个交接，页面照常能编辑），写好交接记录，那个窗口照它在后台把文档也载入（early/start.ts）；
 * 松手时再交接一次，版本、位置都没变就用同一条记录，那一页直接换上，变了就换一条新的、页面重新载入（moveToWindow）。
 * 浏览器里、没有它的外壳（比工作台旧）里什么都不做
 */
export async function readyNewWindow(tabId: string): Promise<void> {
  const api = shell();
  if (typeof api?.readyWindow !== 'function' || movingStore.get() !== null) return;
  const tab = docTabs.store.get().tabs.find(each => each.id === tabId);
  if (!tab || shownIn(tabId).length > 1) return;
  unreadyRecord();
  const mine: NonNullable<typeof readied> = { tabId, record: null };
  readied = mine;
  let record: HandoffRecord | null = null;
  if (tab.target.kind === 'document') {
    const hand = await Promise.race([handIn(tab, '', '').catch(() => null), new Promise<null>(resolve => setTimeout(resolve, READY_HAND, null))]);
    if (readied !== mine) return; // 又不移了，或者换了一个
    const now = docTabs.store.get().tabs.find(each => each.id === tabId);
    if (hand?.ok && now && identityOf(now.target) === identityOf(tab.target)) record = recordFor(now, newHandoffId(), hand.version);
    if (record && !writeHandoff(record)) record = null;
  }
  mine.record = record;
  try { api.readyWindow(`${location.origin}${location.pathname}?waiting=${record?.id ?? '1'}${record ? hashOf(record.target) : ''}`); } catch { /* 外壳不认：松手时照旧新开 */ }
}

/** 又不移了（回到了窗口里、Esc、菜单关了；没移成时 failed：备着的已经归了那一次移动）：备着的窗口不要了（外壳再留几秒） */
export function unreadyNewWindow(failed = false) {
  if (!readied && !failed) return;
  unreadyRecord();
  try { shell()?.readyWindow?.(null); } catch { /* 外壳不认 */ }
}
function unreadyRecord() {
  if (readied?.record) dropHandoff(readied.record.id);
  readied = null;
}

/** 标签 tab 现在的交接记录：地址、标题、读者在哪里、回执说的版本 */
const recordFor = (tab: Tab, id: string, version: string | null): HandoffRecord =>
  ({ v: RECORD_VERSION, id, at: Date.now(), hash: decoded(hashOf(tab.target)), target: copyTarget(tab.target), title: tab.title, view: viewNow(tab), version });
/** 两条记录说的是不是同一份、同一版、同一个位置：先写下的那一条还能用 */
const sameRecord = (one: HandoffRecord, other: HandoffRecord) => one.hash === other.hash && one.version === other.version && JSON.stringify(one.view) === JSON.stringify(other.view);

/** 频道上听 id 的话：hello、taken、failed 各记下（先到的 taken 也算 hello），等它们的 wait */
function listen(line: BroadcastChannel, id: string) {
  let hello = false;
  let end: HandoffMessage | null = null;
  const waiters = new Set<() => void>();
  line.onmessage = (event: MessageEvent) => {
    const data = event.data as Partial<HandoffMessage> | null;
    if (!data || typeof data !== 'object' || data.id !== id) return;
    if (data.type === 'hello') hello = true;
    else if ((data.type === 'taken' || data.type === 'failed') && !end) {
      hello = true;
      end = { type: data.type, id, ...(typeof data.why === 'string' ? { why: data.why.slice(0, 40) } : {}) };
    } else return;
    for (const wake of [...waiters]) wake();
  };
  /** 等 test 成立，最多 within 毫秒：成立了 true */
  const wait = (test: () => boolean, within: number) => new Promise<boolean>((resolve) => {
    if (test()) { resolve(true); return; }
    const timer = setTimeout(() => { waiters.delete(wake); resolve(test()); }, within);
    const wake = () => { if (!test()) return; clearTimeout(timer); waiters.delete(wake); resolve(true); };
    waiters.add(wake);
  });
  return {
    hello: (within: number) => wait(() => hello, within),
    end: async (within: number) => ((await wait(() => end !== null, within)) ? end : null),
  };
}

/**
 * 把标签 tabId 移到 open 打开的窗口（上面的说明）。label：目标在提示条里叫什么（不给照 open 的）。
 * 回 moved：新窗口接管了（原标签关了；窗口里只有它一个标签时不关，一个窗口至少留一个标签，调用的人自己看要不要关窗口：小窗口关掉它；
 * 关的时候读者点了「取消」也留着；等的时候读者在这个标签里打开了别的文件，这个标签不关）；kept：交不出、没开成、新窗口没接管，标签留在这里（提示条说过了）；refused：没有这个标签、
 * 另一个标签正在移、它两栏都显示着（同一个文件两种视图并排，先取消并排再移）、这个浏览器没有 BroadcastChannel
 */
export async function moveToWindow(tabId: string, { open, label }: { open: Opener | ((address: string) => Promise<boolean>); label?: string }): Promise<MoveOutcome> {
  if (movingStore.get() !== null) return 'refused';
  const tab = docTabs.store.get().tabs.find(each => each.id === tabId);
  if (!tab) return 'refused';
  const where = label ?? (open as Opener).where ?? t('新窗口');
  const name = tab.title || t('这个标签页');
  if (shownIn(tabId).length > 1) {
    toast(t('先取消并排，再移到{0}。', where), { duration: 6000 });
    return 'refused';
  }
  const line = channel();
  if (!line) {
    toast(t('没能打开{0}。', where), { tone: 'error', duration: 6000 });
    return 'refused';
  }
  movingStore.set(tabId);
  const target = copyTarget(tab.target);
  // 备着的窗口是给它备的（readyNewWindow）：从这里起归这一次
  const early = readied?.tabId === tabId ? readied.record : null;
  if (readied?.tabId === tabId) readied = null;
  let id: string | null = null;
  try {
    // 1. 交接
    const hand = await handIn(tab, where, name);
    if (!hand.ok) {
      const { text } = hand;
      toast(hand.words, text ? { tone: 'error', action: t('下载成文件'), onAction: () => downloadWords(text, hand.name), duration: 30000 } : { tone: 'error', duration: 8000 });
      return 'kept';
    }
    // 交接的时候这个标签关了、换成了别的：什么都不移
    const now = docTabs.store.get().tabs.find(each => each.id === tabId);
    if (!now || identityOf(now.target) !== identityOf(target)) return 'kept';
    // 2. 记录、地址。备着窗口时写下的那一条还是这一版、这个位置：接着用它，那个窗口已经照它把文档载入了
    const hash = hashOf(now.target);
    const fresh = recordFor(now, newHandoffId(), hand.version);
    const record = early && sameRecord(early, fresh) ? { ...fresh, id: early.id } : fresh;
    id = record.id;
    if (!writeHandoff(record)) {
      toast(t('没能打开{0}。', where), { tone: 'error', duration: 6000 });
      return 'kept';
    }
    const heard = listen(line, id);
    let opened = false;
    try { opened = await open(`${location.origin}${location.pathname}?handoff=${id}${hash}`); } catch { opened = false; }
    if (!opened) {
      dropHandoff(id);
      toast(t('没能打开{0}。', where), { tone: 'error', duration: 6000 });
      return 'kept';
    }
    // 3. 等新窗口：读到了记录，再接管
    if (!(await heard.hello(HANDOFF_TIMES.hello))) {
      dropHandoff(id);
      const again = (open as Opener).again === true;
      toast(t('{0}没有打开，「{1}」留在这里。', where, name), again
        ? { action: t('在新标签页打开'), onAction: () => void moveToWindow(tabId, { open: openBrowserTab(), ...(label ? { label } : {}) }), duration: 15000 }
        : { duration: 8000 });
      return 'kept';
    }
    const end = await heard.end(HANDOFF_TIMES.taken);
    if (end?.type !== 'taken') {
      toast(t('{0}没能接管「{1}」，标签留在这里。', where, name), { tone: 'error', duration: 8000 });
      return 'kept';
    }
    // 4. 接管了：关原标签（还在等的再问一次；窗口里只有它一个时不关）。等的时候读者在这个标签里打开了别的（侧栏的一行在活动标签里换，
    // 标签 id 不变）：移走的是原来那一份，这个标签现在显示的没让移，不关（关了读者就丢了这个标签）
    movingStore.set(null);
    const still = docTabs.store.get().tabs.find(each => each.id === tabId);
    if (still && identityOf(still.target) === identityOf(target)) await closeTab(tabId).catch(() => false);
    return 'moved';
  } finally {
    line.close();
    if (id) dropHandoff(id);
    if (early) dropHandoff(early.id);
    if (movingStore.get() === tabId) movingStore.set(null);
  }
}

/**
 * 小窗口的返回箭头（0.5.2 窗口方案 2.3，Topbar.tsx；规格：“点击后在完整 Gallery 主窗口打开或定位当前文件，保留刚才的编辑内容。其余快速浏览标签仍留在小窗口”）：
 * 把活动标签移到主窗口（moveToWindow，外壳的 toMainWindow：最近用过的主窗口；只剩小窗口时把留着的主窗口带着它的标签恢复出来），交不出、没开成、
 * 主窗口没接管时什么都不动（提示条照 moveToWindow 说）。移走以后这个窗口一个别的标签都没有了（moveToWindow 不关最后一个标签，它还在、还是那一份）：
 * 关掉小窗口（外壳的 closeWindow，和点窗口的关闭按钮一样先问页面）。没有活动标签（什么都没打开）时只把主窗口叫到前面（工作台的地址，不带 #）
 */
export async function backToMain(): Promise<MoveOutcome | 'shown'> {
  const { tabs, active } = docTabs.store.get();
  const tab = tabs.find(each => each.id === active);
  if (!tab) {
    await openMainWindow()(`${location.origin}${location.pathname}`);
    return 'shown';
  }
  const identity = identityOf(tab.target);
  const outcome = await moveToWindow(tab.id, { open: openMainWindow() });
  if (outcome !== 'moved') return outcome;
  const left = docTabs.store.get().tabs;
  if (left.length === 1 && left[0].id === tab.id && identityOf(left[0].target) === identity) {
    try { shell()?.closeWindow?.(); } catch { /* 外壳不认：窗口留着 */ }
  }
  return outcome;
}

/** 每隔一会儿看一次 test，成立了 true，过了 within 毫秒 false */
async function until(test: () => boolean, within: number, every = 100): Promise<boolean> {
  const end = Date.now() + within;
  for (;;) {
    if (test()) return true;
    if (Date.now() >= end) return false;
    await new Promise(resolve => setTimeout(resolve, Math.min(every, Math.max(0, end - Date.now()))));
  }
}

/**
 * 新窗口打开了 target 以后：它接管了 null；没接管成，说为什么（missing：找不到、文件不在了，或打开的是别的；timeout：页面等到 deadline 都没连上）。
 * 有会话的种类等显示着它的那一栏的会话连上（任何一栏），别的等它的标签在、是活动的
 */
async function arrived(target: TabTarget, deadline: number): Promise<string | null> {
  const gone = () => {
    const tab = docTabs.tabOf(target);
    return !tab || tabGone(target, workspaceStore.get());
  };
  if (gone()) return 'missing';
  const taken = () => (sessionKind(target)
    ? PANE_IDS.some(pane => { const state = paneState(pane); return state.connected && showsTarget(state.slug, target); })
    : identityOf(docTabs.active()?.target ?? { kind: 'page', slug: '' }) === identityOf(target));
  let missing = false;
  const ok = await until(() => taken() || (missing = gone()), Math.max(0, deadline - Date.now()));
  return ok && !missing ? null : missing ? 'missing' : 'timeout';
}

/** 窗口刚载入、地址带着交接时：等它第一次打开了什么（工作台读好了列表、ensureCurrent 打开了地址说的或别的），最多到 deadline */
const firstOpened = (deadline: number) => until(() => workspaceStore.get().status === 'ready' && navStore.get().current !== null, Math.max(0, deadline - Date.now()));

/** 从窗口的地址上去掉 ?handoff=（别的查询参数、# 照旧） */
function dropParam() {
  try {
    const params = new URLSearchParams(location.search);
    if (!params.has('handoff')) return;
    params.delete('handoff');
    const rest = params.toString();
    history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  } catch { /* 沙箱环境不支持 */ }
}

/**
 * 新窗口一侧（上面的说明）：search、hash 是地址的查询部分和 # 部分。open：打开它的办法（navigation.ts openAddress 给：在这个窗口的新标签里打开，
 * 开着的换过去）；不给时是这个窗口自己的地址（main.tsx：窗口刚载入），地址上的 ?handoff= 去掉，工作台照常打开 #。
 * 地址里没有交接、记录不在或读不成、# 对不上时 null（调用的人照常打开；自己的地址上的参数照样去掉）；有时回一个 Promise：打开那一步做完就好
 * （open 给了时是它；接管与否接着在后台等，再说 taken 或 failed）
 */
export function takeHandoff(search: string, hash: string, open?: () => Promise<unknown>): Promise<void> | null {
  const id = handoffIdOf(search);
  if (!open) dropParam();
  if (!id) return null;
  const record = readHandoff(id);
  dropHandoff(id);
  if (!record || !sameHash(hash, record)) return null;
  const line = channel();
  if (!line) return null;
  keepEarly(id);
  const deadline = Date.now() + HANDOFF_TIMES.taken;
  const say = (message: HandoffMessage) => { try { line.postMessage(message); } catch { /* 频道关了 */ } };
  say({ type: 'hello', id });
  // 位置交给 recall.ts：地址照常打开时（不带 fresh）页面放回读者离开时那里，光标随焦点回来（ReportView focusBack）
  if (record.view) leftPage(tabKey(record.target), record.view);
  const opening = open ? Promise.resolve().then(open).then(() => {}, () => {}) : firstOpened(deadline).then(() => {});
  void opening
    .then(() => arrived(record.target, deadline))
    .then(why => say(why === null ? { type: 'taken', id } : { type: 'failed', id, why }), () => say({ type: 'failed', id, why: 'error' }))
    .finally(() => line.close());
  return opening;
}

// 开发时（Vite 的开发服务，场景也用它）：控制台和测试里移标签
if (import.meta.env.DEV) (window as Window & { __galleryHandoff?: unknown }).__galleryHandoff = { moveToWindow, backToMain, openBrowserTab, openNewWindow, openMainWindow, store: movingStore, times: HANDOFF_TIMES };

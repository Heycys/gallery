import { t } from '../../../shared/i18n/index.mjs';
import { fileOfEntry } from '../../../shared/project-id.mjs';
import { handGrant, readWhy, stayWhy } from '../../../shared/handover.mjs';
import { createDocSessions } from '../../../shared/view-sessions.mjs';
import { createStore } from '../lib/store';
import type { SaveReceipt } from '../session/protocol';
import { keyEntry, keyFace } from './tabs';

/**
 * 这个工作台窗口里每个文件的“文档会话”（B2，docs/workbench.md「One view writes at a time」）：同一个文件的文档视图（编辑页）和源码、原文视图（纯文本页）
 * 是两种页面，同一时间只有一个拿着编辑权。换视图时（state/handoff.ts）先严格交接（session/guard.ts handOver），结果记在这里：
 * - handing：正在交接的文件 id（顶栏的开关这时显示忙、按不动：features/topbar/SourceFace.tsx）；
 * - last：每个文件最近一次交接，换去哪个视图、拿到什么（edit：能编辑；read：只读，why 说为什么），B3、B4 的源码、原文编辑照它；
 * - hands：交给下一页的那一手（键是标签的键，带 ?view=），报告区载入那一页时取走一次（takeHand：iframe 的 data-hand，文档视图只读时地址带 ?hold=）。
 *   过了 HAND_FOR 没取走的作废（读者接着又去了别处）；之后再载入（刷新、回访、别的窗口）由页面自己照浏览器里的草稿判断（shared/handover.mjs draftsGate）。
 *   那一手是 shared/view-sessions.mjs 文档会话（createDocSessions 的一个实例，多宿主 H18 panes-on-core）的：按文件 id 一份会话，视图是标签的键，
 *   交给、取走一次、过期都是它的（handed、takeHand）。handing（整个窗口同时一个）和 last（顶栏、源码编辑读的样子）照旧是这里的。
 */

export type HandView = 'document' | 'source' | 'raw';
export interface Hand { grant: 'edit' | 'read'; why: string | null; from: HandView }
export interface DocSession { view: HandView; grant: 'edit' | 'read'; why: string | null; at: number }
interface State { handing: string | null; last: Record<string, DocSession> }

/** 交给下一页的那一手多久内算数 */
export const HAND_FOR = 15000;

export const docSessionsStore = createStore<State>({ handing: null, last: {} });

/** view-sessions 的文档会话（createDocSessions），这里用到的那两样（它是 JavaScript，类型照默认值推，这里照工作台的说） */
interface HandSessions {
  handed(file: string, from: HandView, key: string, options: { grant: 'edit' | 'read'; why: string | null; at: number }): unknown;
  takeHand(file: string, key: string, at: number): Hand | null;
}
/** 交给下一页的那一手：键是文件 id，视图是标签的键（带 ?view=），HAND_FOR 内取走一次 */
const hands = (createDocSessions as unknown as (options: { handFor: number }) => HandSessions)({ handFor: HAND_FOR });

/** 条目（~fp-<文件夹 id>/<文件 id>，可带 ?view=）的文件 id；不是文件夹里的文档时就是它自己 */
export const fileOfKey = (key: string) => fileOfEntry(keyEntry(key)) ?? keyEntry(key);

/** 文件 file 开始交接（null：交接完了） */
export function handing(file: string | null) {
  docSessionsStore.set(state => (state.handing === file ? state : { ...state, handing: file }));
}

/** 交接完了：文件 file 换到视图 view（标签的键 key），拿到 grant（why：只读的原因）；read 的交给下一页 */
export function handed(key: string, from: HandView, grant: 'edit' | 'read', why: string | null) {
  const file = fileOfKey(key);
  const view = (keyFace(key) ?? 'document') as HandView;
  const at = Date.now();
  docSessionsStore.set(state => ({ handing: state.handing === file ? null : state.handing, last: { ...state.last, [file]: { view, grant, why, at } } }));
  // read：交给这一页一手 read；edit：没有（这一页照它自己的闸门），原来那一手作废
  hands.handed(file, from, key, { grant, why, at });
}

/** 报告区载入键 key 的页面：交给它的那一手（取走一次），没有、过期了是 null */
export function takeHand(key: string, now = Date.now()): Hand | null {
  const hand = hands.takeHand(fileOfKey(key), key, now);
  return hand ? { grant: hand.grant, why: hand.why, from: hand.from } : null;
}

/** 文件 file 最近一次交接（没有交接过是 null） */
export const lastHand = (file: string): DocSession | null => docSessionsStore.get().last[file] ?? null;

/** 视图的名字（提示里说的） */
export const viewName = (view: HandView) => (view === 'source' ? t('源码视图') : view === 'raw' ? t('原文视图') : t('文档视图'));

/**
 * 交接说不换（stay）时提示条说的话，按回执的原因分（shared/handover.mjs stayWhy；B2 评审的 high：页面带 hold 时把交不出的留在自己页面上，不能一律说成存储满了）：
 * from 是要离开的视图，to 是要去的。cards：还有卡片没定（编辑页的冲突卡片，表格页卡片上的修改）；late：页面没及时回答，或者有字已经发出、还没回答；
 * waiting：表格页有字在等那一行读进来；page：普通网页有字没能写进文件（被拒、文件在外面改了），还在页面上；
 * lost：有字既没写进文件、这个浏览器也没能留下（存储满了或被禁用；纯文本页交回来的字随提示给「下载成文件」，handoff.ts）
 */
export function stayWords(receipt: SaveReceipt, from: HandView, to: HandView): string {
  const why = stayWhy(receipt);
  if (why === 'cards') return t('{0}里还有卡片上的改动没定，先在卡片上处理好，再换到{1}。', viewName(from), viewName(to));
  if (why === 'late') return t('{0}没有及时交出还在保存的改动，先不换到{1}，稍等一下再试。', viewName(from), viewName(to));
  if (why === 'waiting') return t('{0}里有字还在等那一行读进来，先不换到{1}，稍等一下再试。', viewName(from), viewName(to));
  if (why === 'page') return t('{0}里有字没能写进文件，还在页面上，先不换到{1}。先把它们存上或复制下来再换。', viewName(from), viewName(to));
  return t('{0}里有字没写进文件，这个浏览器也没能留下它们（存储空间满了，或被禁用），先不换到{1}。等它们写进文件再换。', viewName(from), viewName(to));
}

/**
 * 分屏里换写的那一栏不换时（split-live，state/splitHand.ts）提示条说的话：from 是在写的那一栏的视图，to 是读者点进去的那一栏的。原因和 stayWords
 * 一样分（shared/handover.mjs stayWhy），另加 stored：有字只留在这台电脑上、还没写进文件（连不上本地服务，或者文件一直在变）。
 * 换视图时它可以换过去只读；这里不换：点的那一栏写的时候，那些字还没在文件里
 */
export function swapWords(receipt: SaveReceipt, from: HandView, to: HandView): string {
  if (receipt.outcome === 'stored') return t('{0}还有改动只留在这台电脑上、没写进文件（连不上本地服务，或者文件一直在变），先不在{1}编辑；等它们写进文件再试。', viewName(from), viewName(to));
  const why = stayWhy(receipt);
  if (why === 'cards') return t('{0}里还有卡片上的改动没定，先在卡片上处理好，再到{1}编辑。', viewName(from), viewName(to));
  if (why === 'late') return t('{0}没有及时交出还在保存的改动，先不在{1}编辑，稍等一下再试。', viewName(from), viewName(to));
  if (why === 'waiting') return t('{0}里有字还在等那一行读进来，先不在{1}编辑，稍等一下再试。', viewName(from), viewName(to));
  if (why === 'page') return t('{0}里有字没能写进文件，还在页面上，先不在{1}编辑。', viewName(from), viewName(to));
  return t('{0}里有字没写进文件，这个浏览器也没能留下它们（存储空间满了，或被禁用），先不在{1}编辑。等它们写进文件再试。', viewName(from), viewName(to));
}

/**
 * 移到另一个窗口不移时（state/windowHandoff.ts moveToWindow：只有交接给 edit 才移）提示条说的话：where 是目标叫什么（新窗口、主窗口、新标签页），
 * name 是标签的名字（「…」带着）。原因和 swapWords 一样分：grant 是 read 时，有字只留在这台电脑上（stored），或页面说不出它存到了哪一版；
 * stay 照 shared/handover.mjs stayWhy（cards、late、waiting、page、lost）
 */
export function moveWords(receipt: SaveReceipt, grant: 'read' | 'stay', where: string, name: string): string {
  if (grant === 'read') {
    if (receipt.outcome === 'stored') return t('先不移到{0}：「{1}」还有改动只留在这台电脑上、没写进文件（连不上本地服务，或者文件一直在变）。等它们写进文件再试。', where, name);
    return t('先不移到{0}：「{1}」的页面说不出它存到了哪一版，稍等一下再试。', where, name);
  }
  const why = stayWhy(receipt);
  if (why === 'cards') return t('先不移到{0}：「{1}」里还有卡片上的改动没定，先在卡片上处理好再移。', where, name);
  if (why === 'late') return t('先不移到{0}：「{1}」没有及时交出还在保存的改动，稍等一下再试。', where, name);
  if (why === 'waiting') return t('先不移到{0}：「{1}」里有字还在等那一行读进来，稍等一下再试。', where, name);
  if (why === 'page') return t('先不移到{0}：「{1}」里有字没能写进文件，还在页面上。先把它们存上或复制下来再移。', where, name);
  return t('先不移到{0}：「{1}」里有字没写进文件，这个浏览器也没能留下它们（存储空间满了，或被禁用）。等它们写进文件再试。', where, name);
}

/** 交接的结果：handOver 的回执和问的时候离开的页面在不在编辑（shared/handover.mjs handGrant），只读时的原因 */
export function handResult(receipt: SaveReceipt, { editing = true, shown = true }: { editing?: boolean; shown?: boolean } = {}) {
  const grant = handGrant(receipt, { editing, shown }) as 'edit' | 'read' | 'stay';
  return { grant, why: grant === 'read' ? readWhy(receipt) : grant === 'stay' ? stayWhy(receipt) : null };
}

import { trashLimitMB } from '../../../shared/preferences.mjs';
import { choose } from '../components/Dialog';
import { toast } from '../components/Toast';
import { createStore } from '../lib/store';
import { leaveReport } from '../session/guard';
import { hideTrashing, revealFolderDoc, settleTrashing, showTrashing } from '../state/folders';
import { currentEntry, followTab, goneQuietly, leaveForTrash, navStore, openReport } from '../state/navigation';
import { resumePicking, selectionStore, setTrashPicked, stopPicking, type PickKind } from '../state/selection';
import { leaveBeside } from '../state/splitNav';
import { tabsStore } from '../state/tabs';
import * as api from './api';
import { acrossAfterLines, acrossUndoSaid, askLinks, askMixed, linksUnseenSaid, missedBesidesPages, notWholeSaid, propsLeftSaid, unreadSaid, whileReading } from './askLinks';
import { copyText, folderPathOf, folderWord, followFolderRename, noBinSaid, pageWord, reloadLevels } from './commands';
import { learnFolderDocs, refreshWorkspace, workspaceStore } from './store';
import type { FolderEntryDoc } from './types';
import { t, told } from '../../../shared/i18n/index.mjs';

/**
 * 侧栏里选中的几项一起移动、移到回收站（docs/workbench.md「Moving several」，批量文件计划 3.7，batch-ui）。整批由服务器管（src/server/folder-batch.mjs、
 * folder-batch-across.mjs：预检、逐项按身份再核、一次链接计划、结果逐项、整批撤销），界面只管选中的、确认、进度和结果：
 * 1. 预检（folderBatchPlan / folderBatchAcrossPlan）：每一项能不能做、影响；
 * 2. 要问的先问：移到回收站两项以上一律确认一次（计划 D9，单项照旧不确认），移动只在有链接要问时问（askLinks.ts，和单项同一句话），跨栏照单项问「仍然移动」；
 * 3. 删除、跨栏之前，所有栏里显示着这一批里的页面各离开一次（leaveInside）；
 * 4. 执行：发出以后 600 ms 还没回答，选择条换成「正在移动 3/40…」和「停止」（SidebarPicks.tsx，batchProgress），每 400 ms 问一次进度；
 * 5. 结果：全做成了是一条提示（带撤销），有没做成的是一张结果卡（逐项写原因；「重试失败的」只把没做成的再预检一次，「撤销已完成的」），
 *    系统回收站收不下的问一次「放进 Gallery 回收区」（每一项凭它自己的确认）。
 * 跑完以后退出多选，读回来源和目标那一栏，标签跟着文件走（文档按文件 id，TB7；没登记的文件的标签按 from → to）。同一时间只跑一批
 */

/** 一批里的一项：交给服务器的（item），和说它用的（种类、在那一栏里的路径、名字；灰着的原因、是不是链接：确认卡里说为什么不能做） */
/** kids：一页的同名文件夹（子页面，S3）：「移动到…」里它和它里面的灰着（不能移进它自己的子页面里） */
export interface BatchPick { item: api.BatchItem; kind: PickKind; path: string; name: string; dim?: string; link?: boolean; kids?: string }
/** 一批：在哪一栏（文件夹 id）选的、选了哪几项；picked：是侧栏的多选里选的（做完退出多选；单项菜单的不碰别处的多选） */
export interface BatchSet { column: string; picks: BatchPick[]; picked?: boolean }
/** 移到哪里：哪一栏（文件夹 id）的哪个文件夹（相对路径，根是 ''） */
export interface BatchPlace {
  column: string; dir: string;
  /**
   * 拖着整批落在那个文件夹的两行之间（batch-drag，features/sidebar/useTreeDnd.ts）：把它们挪到落下的地方（folder/order 的锚点 move，0.5.2 文件树 ⑤：
   * 不再发那一层整层的新顺序，分页读着的大文件夹也一样）。here 是做完以后真在那一层里的 key（做成了的、本来就在那里的），只挪它们；
   * 没有这一项（「移动到…」、落在文件夹那一行上）照服务器的顺序
   */
  order?: (here: ReadonlySet<string>) => api.OrderMove | null;
}

/** 进度（选择条上显示，SidebarPicks.tsx）：发出以后 600 ms 还没回答才有 */
export interface BatchProgress { column: string; op: 'move' | 'trash' | 'across'; done: number; total: number; stopping: boolean }
export const batchProgress = createStore<BatchProgress | null>(null);
/** 发出以后多久还没回答才显示进度、之后每隔多久问一次（计划 3.7） */
const SHOW_AFTER = 600;
const POLL_EVERY = 400;

const keyItem = (key: string): api.BatchItem | null => {
  const at = key.indexOf(':');
  const kind = key.slice(0, at);
  const value = key.slice(at + 1);
  return kind === 'doc' ? { doc: value } : kind === 'dir' ? { dir: value } : kind === 'file' ? { file: value } : null;
};
const nameOf = (relative: string) => relative.slice(relative.lastIndexOf('/') + 1);
const parentOf = (relative: string) => (relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '');
const fail = (error: unknown) => toast((error as Error).message || t('操作失败'), { tone: 'error', duration: 6000 });
/** 一串名字：最多 most 个，多了后面「等」 */
const namesSaid = (names: string[], most = 5) => (names.length > most ? t('{0} 等', names.slice(0, most).join(t('、'))) : names.join(t('、')));

/** 侧栏里现在选中的（不在多选里、没选时 null） */
export function pickedSet(): BatchSet | null {
  const state = selectionStore.get();
  if (!state.mode || !state.column || !state.keys.length) return null;
  const picks = state.keys.flatMap((key): BatchPick[] => {
    const fact = state.facts[key];
    const item = keyItem(key);
    return fact && item ? [{ item, kind: fact.kind, path: fact.path, name: fact.name, ...(fact.dim ? { dim: fact.dim } : {}), ...(fact.link ? { link: true } : {}), ...(fact.kids ? { kids: fact.kids } : {}) }] : [];
  });
  return picks.length ? { column: state.column, picks, picked: true } : null;
}

/** 侧栏一行自己（单项菜单的「移动到…」「移到回收站」走同一条批量路由，项数为 1：计划 D15）；还没有文件 id 的文档（没给 doc）按路径 */
export const onePick = (column: string, kind: PickKind, path: string, doc?: string, kids?: string): BatchSet => ({
  column, picks: [{ item: kind === 'doc' && doc ? { doc } : kind === 'dir' ? { dir: path } : { file: path }, kind, path, name: nameOf(path), ...(kids ? { kids } : {}) }],
});

/** 复制选中的几项在电脑上的完整路径，一行一个（批量菜单的「复制路径」：交给 Agent 正好用） */
export function copyPickedPaths(set: BatchSet) {
  const paths = set.picks.map(pick => folderPathOf(set.column, pick.path)).filter((each): each is string => Boolean(each));
  if (!paths.length) { toast(t('找不到这个本地文件夹')); return; }
  copyText(paths.join('\n'), paths.length > 1 ? t('已复制 {0} 个路径', paths.length) : t('已复制路径'));
}

/* ---------------- 离开、进度 ---------------- */

/** target（一个标签显示着的：一篇文档，或文件视图里的一个文件）是不是在这一批里（选中的那一项，或在选中的文件夹里） */
function holds(set: BatchSet) {
  const prefix = `~${set.column}/`;
  const docs = new Set(set.picks.flatMap(pick => ('doc' in pick.item ? [pick.item.doc] : [])));
  const files = new Set(set.picks.filter(pick => pick.kind === 'file').map(pick => pick.path));
  const dirs = set.picks.filter(pick => pick.kind === 'dir').map(pick => pick.path);
  const under = (relative: string) => dirs.some(dir => relative.startsWith(`${dir}/`));
  return (target: { kind: string; slug: string } | null | undefined) => {
    if (!target || !target.slug.startsWith(prefix)) return false;
    const rest = target.slug.slice(prefix.length);
    if (target.kind === 'document') return docs.has(rest) || under(workspaceStore.get().reports[target.slug]?.rel ?? '');
    if (target.kind === 'file') return files.has(rest) || under(rest);
    return false;
  };
}

/** 标签里开着的、在这一批里的有几项（确认卡说「N 项开着，会先存好」） */
const openIn = (set: BatchSet) => {
  const inBatch = holds(set);
  return new Set(tabsStore.get().tabs.filter(tab => inBatch(tab.target)).map(tab => tab.target.slug)).size;
};

/**
 * 删除、移到另一栏之前（计划 3.7、3.9）：所有栏里显示着这一批里的页面，各离开一次，把还在等的修改交出来：焦点栏的照 leaveReport，
 * 分屏的另一栏照 leaveBeside（state/splitNav.ts，那一栏自己的连接）。答焦点栏显示着的是这一批里的哪一个（不是时 null）：删完以后它不在了，
 * 不说「没有找到这个页面」盖掉提示（goneQuietly）；移到另一栏以后跟到新地址
 */
export async function leaveInside(set: BatchSet): Promise<string | null> {
  const inBatch = holds(set);
  const shown = navStore.get().current;
  const focused = inBatch(shown) ? shown!.slug : null;
  if (focused) await leaveReport();
  await leaveBeside(target => inBatch(target));
  return focused;
}

let stopNow: (() => void) | null = null;
/** 选择条上的「停止」：正在做的那一项（删除时那一块）做完，后面的不动 */
export function stopBatch() { stopNow?.(); }

/** 等 running 回答；600 ms 还没回答就显示进度、每 400 ms 问一次 status，读者点「停止」时 cancel */
async function watched<T>(column: string, op: BatchProgress['op'], total: number, running: Promise<T>, status: () => Promise<{ done: number; total: number }>, cancel: () => Promise<unknown>): Promise<T> {
  let over = false;
  let timer = 0;
  const poll = async () => {
    if (over) return;
    try {
      const now = await status();
      if (!over) batchProgress.set(s => (s ? { ...s, done: now.done, total: now.total || s.total } : s));
    } catch { /* 下一次再问 */ }
    if (!over) timer = window.setTimeout(() => void poll(), POLL_EVERY);
  };
  const shown = window.setTimeout(() => {
    if (over) return;
    batchProgress.set({ column, op, done: 0, total, stopping: false });
    void poll();
  }, SHOW_AFTER);
  stopNow = () => {
    if (over || batchProgress.get()?.stopping) return;
    batchProgress.set(s => (s ? { ...s, stopping: true } : s));
    void cancel().catch(() => {});
  };
  try {
    return await running;
  } finally {
    over = true;
    window.clearTimeout(shown);
    window.clearTimeout(timer);
    stopNow = null;
    batchProgress.set(null);
  }
}

/** 同一时间只跑一批（点了两下、Delete 按了两次）；结果卡上的「重试失败的」等这一批收完再开（later） */
let busy = false;
const later = (run: () => unknown) => { window.setTimeout(() => void run(), 0); };
async function once(run: () => Promise<void>) {
  if (busy) { toast(t('另一批操作还在进行，等它做完再试')); return; }
  busy = true;
  try { await run(); } finally { busy = false; }
}

/* ---------------- 说法 ---------------- */

/** 几种各几项：「3 篇文档、1 个文件夹（含 12 个文件）、2 个其他文件」 */
function kindsSaid(impact: { docs: number; dirs: number; files: number; inside: number }) {
  const parts = [
    ...(impact.docs ? [t('{0} 篇文档', impact.docs)] : []),
    ...(impact.dirs ? [impact.inside ? t('{0} 个文件夹（含 {1} 个文件）', impact.dirs, impact.inside) : t('{0} 个文件夹', impact.dirs)] : []),
    ...(impact.files ? [t('{0} 个其他文件', impact.files)] : []),
  ];
  return parts.join(t('、'));
}

/** 不能做的一项为什么，说短一点（确认卡的「其中 1 项不能删除：.git（版本库）」）：版本库、依赖或构建、链接、旧版文档、硬链接，别的照服务器的话 */
function whyShort(item: api.BatchPlanItem, pick: BatchPick | undefined) {
  if (item.reason === 'readonly' || (item.reason === 'dim' && pick?.dim === 'vcs')) return t('版本库');
  if (item.reason === 'dim') return t('依赖或构建的文件夹');
  if (item.reason === 'link') return t('链接');
  if (item.reason === 'legacy') return t('旧版 Gallery 文档');
  if (item.reason === 'hardlink') return t('硬链接');
  return told(item) ?? t('不能做');
}

/** 一项的结果没有服务器的话时怎么说：点了停止、没做 */
const stateSaid = (result: { state: string; reason?: string }) => (result.state === 'cancelled' ? t('点了停止，没有动') : t('没有做'));
/** 结果卡里的一行：「名字：原因」 */
const lineOf = (name: string, result: { state: string; reason?: string; message?: string; text?: string; values?: unknown[] }) => t('{0}：{1}', name, told(result) ?? stateSaid(result));

/** 预检里的名字和那一项（结果只带 key） */
const itemsOf = (plan: { items: api.BatchPlanItem[] }) => new Map(plan.items.map(item => [item.key, item]));

/**
 * 结果分成：做成了的、预检就说过不能做的（refused：确认卡里已经列过，不再出结果卡，提示条上带一句）、没做成的（执行时失败、跳过、停下了的）；
 * 移动的 noop（已经在那里）不算没做成；随文件夹一起的不另算
 */
function sorted(results: api.BatchResult[], plan: { items: api.BatchPlanItem[] }) {
  const items = itemsOf(plan);
  const own = results.filter(result => !result.covered && !(result.state === 'skipped' && result.reason === 'noop'));
  const early = (result: api.BatchResult) => items.get(result.key)?.verdict === 'refused';
  return {
    done: own.filter(result => result.state === 'done'),
    refused: own.filter(result => result.state !== 'done' && early(result)),
    left: own.filter(result => result.state !== 'done' && !early(result)),
  };
}

/** 没做成的那几项再做一次用的一批：从预检的那一项来（种类、路径、名字），按它的 key */
function retrySet(set: BatchSet, plan: { items: api.BatchPlanItem[] }, keys: string[]): BatchSet {
  const items = itemsOf(plan);
  const picks = keys.flatMap((key): BatchPick[] => {
    const item = items.get(key);
    const asked = keyItem(key);
    return item && asked ? [{ item: asked, kind: item.kind, path: item.path, name: item.name }] : [];
  });
  return { column: set.column, picks };
}

/** 预检里一项能做的都没有：一项时一条提示说为什么，几项时一张卡逐项写 */
async function nothingToDo(plan: { items: api.BatchPlanItem[] }, title: string, sameSaid: string | null) {
  const own = plan.items.filter(item => !item.covered);
  if (sameSaid && own.every(item => item.verdict === 'noop')) { toast(sameSaid, { routine: true }); return; }
  if (own.length === 1) { toast(told(own[0]) ?? t('操作失败'), { tone: 'error', duration: 6000 }); return; }
  await choose({ title, items: own.map(item => t('{0}：{1}', item.name, told(item) ?? t('不能做'))), actions: [{ id: 'ok', label: t('知道了'), primary: true }], cancelId: 'ok' });
}

/* ---------------- 移到回收站 ---------------- */

/**
 * 把这一批移到回收站：预检，两项以上（读者选了几项，计划 D9）先确认一次（几篇文档、几个文件夹、几个其他文件，几篇别的文档链接到它们，在收藏、合集里的，
 * 开着的，不能删的和为什么），离开显示着它们的页面，执行。confirm：要不要确认（单项菜单、单独一项不确认，和单项删除一样）
 */
export function trashPicks(set: BatchSet, { confirm = set.picks.length > 1 }: { confirm?: boolean } = {}) {
  return once(() => trashRun(set, confirm));
}

async function trashRun(set: BatchSet, confirm: boolean) {
  // 侧栏上先拿掉（tree-place，用户 2026-12-17 第 36 条；state/folders.ts trashingStore）：不确认的（单项）点了就拿掉，要确认的点了确认才拿掉；
  // 预检就不能删的、没删成的放回来，删成了的等那一栏读过再去掉记号
  const early = confirm ? [] : set.picks.map(pick => pick.path);
  const earlyMark = hideTrashing(set.column, early);
  let plan: api.BatchPlan;
  try { plan = await whileReading(api.folderBatchPlan(set.column, 'trash', set.picks.map(pick => pick.item))); } catch (error) { showTrashing(set.column, early, earlyMark); fail(error); return; }
  const own = plan.items.filter(item => !item.covered);
  const live = own.filter(item => item.verdict === 'ok');
  const refused = own.filter(item => item.verdict !== 'ok');
  if (!live.length) { showTrashing(set.column, early, earlyMark); await nothingToDo(plan, t('这几项都不能删除'), null); return; }
  if (confirm) {
    const picks = new Map(set.picks.map(pick => [pick.path, pick]));
    const { impact } = plan;
    const items: string[] = [];
    if (impact.links.count) items.push(t('{0} 篇别的文档链接到它们：{1}', impact.links.count, impact.links.count > impact.links.names.length ? t('{0} 等', impact.links.names.join(t('、'))) : impact.links.names.join(t('、'))));
    const unread = impact.links.count ? notWholeSaid(impact.links) : impact.links.reading ? t('文件夹还在读取，可能还有文档链接到它们') : null;
    if (unread) items.push(unread);
    const inside = unreadSaid(impact.links);
    if (inside) items.push(inside);
    if (impact.favorites) items.push(t('{0} 项在收藏里：删掉以后那里显示为找不到', impact.favorites));
    for (const collection of impact.collections ?? []) items.push(t('{0} 项在合集「{1}」里：删掉以后那里显示为找不到', collection.count, collection.title || t('未命名合集')));
    const open = openIn(set);
    if (open) items.push(t('{0} 项开着，会先存好', open));
    if (refused.length) items.push(t('其中 {0} 项不能删除：{1}', refused.length, namesSaid(refused.map(item => t('{0}（{1}）', item.name, whyShort(item, picks.get(item.path)))))));
    const limit = trashLimitMB();
    const bin = limit === 0 ? (impact.bin?.ok === false ? t('这里用不了系统回收站：删之前会再问一次，要不要放进 Gallery 自己的回收区。') : t('进系统回收站，可以撤销，也能在系统回收站里还原。')) : impact.bin?.ok === false
      ? t('这里用不了系统回收站。单项超过 {0} MB 时，会先询问是否保留在 Gallery。', limit)
      : t('单项超过 {0} MB 时移到系统回收站，其余先留在 Gallery 回收区。', limit);
    const choice = await choose({
      title: t('把 {0} 项移到回收站？', live.length),
      message: t('{0}。{1}', kindsSaid(impact), bin),
      ...(items.length ? { items } : {}),
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'trash', label: t('移到回收站'), primary: true, danger: true }],
      cancelId: 'cancel',
    });
    if (choice !== 'trash') return;
  }
  // 页面的子页面文件夹里混着别的文件（docs/folders.md「Subpages」）：先问一次，答案对这一批的页面都算
  let folder: 'with' | 'without' | undefined;
  if (plan.mixed?.length) {
    const chosen = await askMixed(plan.mixed[0], 'trash');
    if (!chosen) { showTrashing(set.column, early, earlyMark); return; }
    folder = chosen;
  }
  const hidden = live.map(item => item.path);
  showTrashing(set.column, early.filter(path => !hidden.includes(path)), earlyMark);
  const mark = hideTrashing(set.column, hidden);
  // 多选收起来（tree-place 检查：在途时选择条不再停在「已选 0 项」、行前的勾选框也收起）；整批没删成（出错）时照原样放回
  const saved = set.picked ? selectionStore.get() : null;
  if (set.picked) stopPicking();
  const focused = await leaveInside(set);
  // 打开着的是其中一项（或在其中的文件夹里）：存好以后马上换走（navigation.ts leaveForTrash），没删成的换回来
  const away: Away | null = focused ? { left: leaveForTrash(focused), key: keyOver(plan, focused) } : null;
  let ran: api.BatchRan;
  try {
    ran = await watched(set.column, 'trash', live.length, api.folderBatchRun(set.column, plan.batch, folder ? { folder } : {}), () => api.folderBatchStatus(set.column, plan.batch), () => api.folderBatchCancel(set.column, plan.batch));
  } catch (error) {
    away?.left(false);
    void settleTrashing(set.column, hidden, undefined, mark).then(() => { if (saved) resumePicking(saved); });
    fail(error);
    return;
  }
  await afterTrash(set, plan, ran, focused, hidden, away, mark);
}

/** 移到回收站时打开着的那一篇（trashRun）：leaveForTrash 的收尾，和它在这一批里是哪一项（它自己，或装着它的文件夹） */
interface Away { left: (ok: boolean) => void; key: string | null }
/** 这一批里装着条目 slug 的那一项（它自己那一行，或它在里面的文件夹），没有时 null */
function keyOver(plan: api.BatchPlan, slug: string) {
  const rel = workspaceStore.get().reports[slug]?.rel;
  if (rel === undefined) return null;
  return plan.items.find(item => !item.covered && (item.path === rel || rel.startsWith(`${item.path}/`)))?.key ?? null;
}

/**
 * hidden：侧栏上先拿掉的那几行（trashRun），这一栏读过一遍以后去掉记号：删成了的已经不在读到的里面，没删成的回来（结果卡出来之前）。
 * 系统回收站收不下、要问的那几项问的时候照旧不画（tree-place 检查：先放回来再拿掉会闪一下），不移了才放回来。away：打开着的那一篇，删成了才算离开，别的换回来
 */
async function afterTrash(set: BatchSet, plan: api.BatchPlan, ran: api.BatchRan, focused: string | null, hidden: string[], away: Away | null, mark: number) {
  if (ran.ask) { showTrashing(set.column, hidden, mark); away?.left(false); return; } // 删除不问链接
  // 打开着的是其中一项、还没换走（开着两个以上标签时它的标签留着，TB7）：侧栏读到它没了时不说「没有找到这个页面」盖掉下面的提示和撤销
  if (focused && currentEntry() === focused && ran.results.some(result => result.state === 'done')) goneQuietly();
  // 多选在发出之前已经收起（trashRun）：这里不再收，读者这期间又开始选的不动
  const items = itemsOf(plan);
  const asked = ran.binAsk ?? [];
  const askedPaths = asked.map(each => items.get(each.key)?.path).filter((path): path is string => path !== undefined);
  const refreshed = refreshWorkspace();
  const settled = settleTrashing(set.column, hidden.filter(path => !askedPaths.includes(path)), refreshed, mark);
  await refreshed;
  const name = (key: string) => items.get(key)?.name ?? '';
  const { done, left, refused } = sorted(ran.results, plan);
  const undo = ran.undo ? () => void undoBatch(set.column, plan.batch, 'trash', items) : null;
  const focusAsked = Boolean(away?.key && asked.some(each => each.key === away.key));
  if (away && !focusAsked) away.left(Boolean(away.key && ran.results.some(result => result.key === away.key && result.state === 'done')));
  if (asked.length || left.length) await settled; // 没删成的先回到侧栏上，再出卡片
  if (asked.length) {
    // 系统回收站收不下的（网络位置、移动硬盘、太大……）：问一次放不放进 Gallery 自己的回收区，带上每一项自己的确认令牌，只跑这几项
    const other = left.filter(result => !asked.some(each => each.key === result.key));
    const first = asked[0];
    const dirs = asked.some(each => items.get(each.key)?.kind === 'dir');
    const choice = await choose({
      title: done.length ? t('已把 {0} 项移到回收站，有 {1} 项系统回收站收不下', done.length, asked.length) : t('系统回收站收不下这 {0} 项', asked.length),
      message: `${noBinSaid(first.reason, name(first.key))}${dirs ? t('整个文件夹会一起移过去，连同里面侧栏没列出的文件。') : ''}${t('要移到 Gallery 自己的回收区吗？在 设置 › 回收区 里能恢复。')}`,
      items: [...asked.map(each => name(each.key)), ...other.map(result => lineOf(name(result.key), result))],
      actions: [...(undo ? [{ id: 'undo', label: t('撤销已完成的') }] : []), { id: 'cancel', label: t('不移了') }, { id: 'gallery', label: t('放进 Gallery 回收区'), primary: true, danger: true }],
      cancelId: 'cancel',
    });
    const kept = focusAsked ? away : null;
    if (choice !== 'gallery') { showTrashing(set.column, askedPaths, mark); kept?.left(false); if (choice === 'undo') undo?.(); return; }
    const only = asked.map(each => each.key);
    const confirms = Object.fromEntries(asked.map(each => [each.key, each.confirm]));
    const retried = askedPaths; // 问的时候一直没画（同一个号），不再拿掉一次
    let again: api.BatchRan;
    try {
      again = await watched(set.column, 'trash', only.length, api.folderBatchRun(set.column, plan.batch, { gallery: true, only, confirms }), () => api.folderBatchStatus(set.column, plan.batch), () => api.folderBatchCancel(set.column, plan.batch));
    } catch (error) { kept?.left(false); void settleTrashing(set.column, retried, undefined, mark); fail(error); return; }
    await afterTrash(set, plan, { ...again, binAsk: [] } as api.BatchRan, null, retried, kept, mark);
    return;
  }
  const lost = done.filter(result => result.lost).length;
  const partial = done.filter(result => result.partial).length;
  const gallery = done.filter(result => result.where === 'gallery').length;
  const notes = [
    ...(refused.length ? [t('{0} 项不能删除，没有动', refused.length)] : []),
    ...(lost ? [t('其中 {0} 项在系统回收站里没找到，可能已被永久删除', lost)] : []),
    ...(partial ? [t('其中 {0} 项有文件正被别的程序占用或刚被改过，没删干净，留在了原处', partial)] : []),
  ];
  if (!left.length) {
    const one = done.length === 1 ? name(done[0].key) : null;
    const said = gallery > 0 && gallery < done.length ? t('{0} 项已移至 Gallery 回收区，{1} 项已移到系统回收站', gallery, done.length - gallery) : gallery === done.length
      ? (one !== null ? t('「{0}」已移至回收区', one) : t('已把 {0} 项移至回收区', done.length))
      : (one !== null ? t('已把「{0}」移到系统回收站', one) : t('已把 {0} 项移到系统回收站', done.length));
    const detail = [...notes, ...(impactSaid(plan.impact) ? [impactSaid(plan.impact)!] : [])].join(t('；')) || undefined;
    const warn = lost > 0 || partial > 0;
    toast(said, { ...(detail ? { detail } : {}), duration: warn ? 9000 : detail ? 7000 : 5000, ...(warn ? { tone: 'error' as const } : {}), ...(undo ? { action: t('撤销'), onAction: undo } : {}) });
    return;
  }
  const choice = await choose({
    title: done.length ? t('已把 {0} 项移到回收站，有 {1} 项没有删除', done.length, left.length) : t('这 {0} 项没有删除', left.length),
    items: [...left.map(result => lineOf(name(result.key), result)), ...notes],
    actions: [...(undo ? [{ id: 'undo', label: t('撤销已完成的') }] : []), { id: 'retry', label: t('重试失败的') }, { id: 'ok', label: t('知道了'), primary: true }],
    cancelId: 'ok',
  });
  if (choice === 'undo') undo?.();
  else if (choice === 'retry') later(() => trashPicks(retrySet(set, plan, left.map(result => result.key)), { confirm: false }));
}

/** 删掉以后受影响的引用，说成一句小字（单项的 referencesSaid 的说法，几项一起） */
function impactSaid(impact: api.BatchImpact) {
  const parts: string[] = [];
  if (impact.links.count) parts.push(t('有 {0} 篇文档链接到它们（{1}），这些链接会失效', impact.links.count, impact.links.count > impact.links.names.length ? t('{0} 等', impact.links.names.join(t('、'))) : impact.links.names.join(t('、'))));
  const unread = unreadSaid(impact.links);
  if (unread) parts.push(unread);
  if (impact.favorites) parts.push(t('{0} 项在收藏里', impact.favorites));
  for (const collection of impact.collections ?? []) parts.push(t('合集「{0}」里有 {1} 个引用显示缺失', collection.title || t('未命名合集'), collection.count));
  return parts.length ? parts.join(t('；')) : null;
}

/* ---------------- 移动 ---------------- */

/** 把这一批移到 to（「移动到…」选的那个文件夹）：同一栏照 moveMany（链接一次写对、能撤销），另一栏逐项移过去（不能撤销） */
export function movePicks(set: BatchSet, to: BatchPlace) {
  return once(() => (to.column === set.column ? moveRun(set, to.dir, to.order) : acrossRun(set, to)));
}

async function moveRun(set: BatchSet, to: string, order?: BatchPlace['order']) {
  const column = set.column;
  let plan: api.BatchPlan;
  try { plan = await whileReading(api.folderBatchPlan(column, 'move', set.picks.map(pick => pick.item), to)); } catch (error) { fail(error); return; }
  const where = folderWord(column, to);
  // 移进一页的同名文件夹（「移动到…」里那一行是那一页，S3）：提示说成了那一页的子页面，和那一行悬停的说法一样（sub-tree 的检查）
  const page = pageWord(column, to);
  const live = plan.items.filter(item => !item.covered && item.verdict === 'ok');
  if (!live.length) {
    const here = where.replace(/\/$/, '');
    await nothingToDo(plan, t('这几项都没法移动'), plan.items.length === 1 ? t('「{0}」已经在「{1}」里了', plan.items[0].name, here) : t('这几项已经在「{0}」里了', here));
    return;
  }
  const many = live.length > 1;
  let links: 'update' | 'keep' | undefined;
  let pages = 0;
  if (plan.ask === 'links') {
    const choice = await askLinks(plan.impact.links, 'move', many);
    if (!choice) return;
    links = choice;
    pages = choice === 'update' ? plan.impact.links.pages ?? 0 : 0;
  }
  // 页面的子页面文件夹里混着别的文件（docs/folders.md「Subpages」）：先问一次
  let folder: 'with' | 'without' | undefined;
  if (plan.mixed?.length) {
    const chosen = await askMixed(plan.mixed[0], 'move');
    if (!chosen) return;
    folder = chosen;
  }
  const run = (options: { links?: 'update' | 'keep' }) => watched(column, 'move', live.length, api.folderBatchRun(column, plan.batch, { ...options, ...(folder ? { folder } : {}) }), () => api.folderBatchStatus(column, plan.batch), () => api.folderBatchCancel(column, plan.batch));
  let ran: api.BatchRan;
  try {
    ran = await run(links ? { links } : {});
    if (ran.ask === 'links') {
      // 预检以后有别的文档新链接到了它们（服务器在执行前又算了一遍）：再问一次
      const choice = await askLinks(ran, 'move', many);
      if (!choice) return;
      links = choice;
      pages = choice === 'update' ? ran.pages ?? 0 : 0;
      ran = await run({ links });
    }
  } catch (error) { reloadLevels(column); fail(error); return; }
  if (ran.ask) return;
  if (set.picked) stopPicking();
  const { done, left, refused } = sorted(ran.results, plan);
  if (order) await placeDropped(column, to, order, ran.results, plan);
  followMoves(column, done);
  revealFolderDoc(column, to);
  reloadLevels(column);
  await refreshWorkspace(); // 收藏、合集里的条目跟着换了路径
  const items = itemsOf(plan);
  const name = (key: string) => items.get(key)?.name ?? '';
  const undo = ran.undo ? () => void undoBatch(column, plan.batch, 'move', items) : null;
  const missed = missedBesidesPages(ran.missed, pages);
  // 属性里的链接留着没改的（ob-relink，askLinks.ts）；没读到的（「A folder never read」：预检时先读过了，这里说还差的；文件夹是不是还在读，按这一次移动答的）
  const unseen = linksUnseenSaid({ ...plan.impact.links, reading: ran.reading });
  const props = [propsLeftSaid(ran.propsLeft), unseen].filter(Boolean).join(t('；'));
  if (!left.length) {
    const one = done.length === 1 ? name(done[0].key) : null;
    const said = page !== null
      ? missed
        ? (one !== null ? t('已成为「{0}」的子页面；{1} 篇文档里的链接没能更新', page, missed) : t('{0} 项已成为「{1}」的子页面；{2} 篇文档里的链接没能更新', done.length, page, missed))
        : (one !== null ? t('已成为「{0}」的子页面', page) : t('{0} 项已成为「{1}」的子页面', done.length, page))
      : missed
        ? (one !== null ? t('已移至 {0}；{1} 篇文档里的链接没能更新', where, missed) : t('已把 {0} 项移至 {1}；{2} 篇文档里的链接没能更新', done.length, where, missed))
        : (one !== null ? t('已移至 {0}', where) : t('已把 {0} 项移至 {1}', done.length, where));
    const detail = [refused.length ? t('{0} 项不能移动，没有动', refused.length) : '', props].filter(Boolean).join(t('；')) || undefined;
    toast(said, { duration: props ? 9000 : detail ? 7000 : 5000, ...(detail ? { detail } : {}), ...(undo ? { action: t('撤销'), onAction: undo } : {}) });
    return;
  }
  const choice = await choose({
    title: done.length ? t('移好了 {0} 项，有 {1} 项没有移动', done.length, left.length + refused.length) : t('这 {0} 项没有移动', left.length + refused.length),
    items: [
      ...refused.map(result => lineOf(name(result.key), result)),
      ...left.map(result => lineOf(name(result.key), result)),
      ...(missed ? [t('{0} 篇文档里的链接没能更新：{1}', missed, namesSaid(ran.missed ?? []))] : []),
      ...(props ? [props] : []),
      // 问过「一并更新」：指向没移动的那几项的链接本来就对，没有改（计划第 5 节）
      ...(links === 'update' ? [t('指向没移动的那几项的链接没有改，它们还在原处')] : []),
    ],
    actions: [...(undo ? [{ id: 'undo', label: t('撤销已完成的') }] : []), { id: 'retry', label: t('重试失败的') }, { id: 'ok', label: t('知道了'), primary: true }],
    cancelId: 'ok',
  });
  if (choice === 'undo') undo?.();
  else if (choice === 'retry') later(() => movePicks(retrySet(set, plan, left.map(result => result.key)), { column, dir: to }));
}

/** 同一栏里移动做成了的（和撤销移回来的）：文档的新位置先记进侧栏（文件 id 不变，标签跟着它），文件夹展开着的几层跟着新名字，没登记的文件的标签按 from → to */
function followMoves(column: string, moved: { key: string; from?: string; to?: string; docs?: { id: string; from?: string; to?: string }[] }[]) {
  const reports = workspaceStore.get().reports;
  const docs = moved.flatMap(result => result.docs ?? []).flatMap((doc): FolderEntryDoc[] => {
    const report = reports[`~${column}/${doc.id}`];
    return report && doc.to ? [{ id: doc.id, name: nameOf(doc.to), path: doc.to, format: report.format ?? '', ...(report.icon ? { icon: report.icon } : {}), ...(report.large ? { large: true } : {}) }] : [];
  });
  if (docs.length) learnFolderDocs(column, null, docs);
  for (const result of moved) {
    if (result.from === undefined || result.to === undefined) continue;
    if (result.key.startsWith('dir:')) followFolderRename(column, result.from, result.to);
    else if (result.key.startsWith('file:')) void followTab(`~${column}/${result.from}`, `~${column}/${result.to}`);
  }
}

/**
 * 拖着整批落在两行之间（batch-drag）：移完以后把那一层的顺序写好（folder/order，和单项拖动的 place 一样存在 Gallery 的数据目录，不动文件），在读回那一层之前，
 * 免得它先按名字画出来再跳。排进去的只有做成了的和本来就在那里的（随文件夹一起的不另算）；撤销时服务器连顺序一起退回（移动前的快照）。写不进顺序不说：文件已经移好了
 */
async function placeDropped(column: string, dir: string, order: NonNullable<BatchPlace['order']>, results: api.BatchResult[], plan: { items: api.BatchPlanItem[] }) {
  const here = new Set(results.filter(result => !result.covered && (result.state === 'done' || (result.state === 'skipped' && result.reason === 'noop'))).map(result => result.key));
  // 选的时候还没有文件 id 的文档（key 是 file:<原来的路径>）：移动时登记了，那一层里它是 doc:<文件 id>（预检的 was）
  const known = new Map(plan.items.flatMap((item): [string, string][] => (item.was && here.has(item.key) ? [[item.was, item.key]] : [])));
  for (const was of known.keys()) here.add(was);
  const asked = here.size ? order(here) : null;
  const body = asked && { ...asked, move: asked.move.map(key => known.get(key) ?? key) };
  if (body) await api.folderOrderMove(column, dir, body).catch(() => {});
}

/** 撤销一批（提示条、结果卡上的「撤销」）：移动按相反的顺序移回，删除从回收站放回原处；有撤销不了的，逐项说明，服务器说能再试的给「重试」 */
async function undoBatch(column: string, batch: string, op: 'move' | 'trash', items: Map<string, api.BatchPlanItem>, only?: string[]) {
  let back: api.BatchUndone;
  try { back = await api.folderBatchUndo(column, batch, only); } catch (error) { fail(error); return; }
  const undone = back.results.filter(result => result.state === 'undone');
  if (op === 'move') {
    followMoves(column, undone);
    for (const result of undone) if (result.to !== undefined) revealFolderDoc(column, parentOf(result.to));
  } else for (const result of undone) if (result.to) revealFolderDoc(column, parentOf(result.to));
  reloadLevels(column);
  await refreshWorkspace();
  const failed = back.results.filter(result => result.state === 'failed');
  const kept = back.kept.length ? t('{0} 篇文档在移动以后又改过，保留了现在的内容，只把链接改了回去：{1}', back.kept.length, namesSaid(back.kept)) : null;
  if (!failed.length) {
    if (kept) toast(op === 'move' ? t('已撤销移动') : t('已撤销'), { detail: kept, duration: 7000 });
    else toast(op === 'move' ? t('已撤销移动') : t('已撤销'), { routine: true });
    return;
  }
  const retry = failed.filter(result => result.retry).map(result => result.key);
  const choice = await choose({
    title: t('撤销了 {0} 项，有 {1} 项没能撤销', undone.length, failed.length),
    items: [...failed.map(result => lineOf(items.get(result.key)?.name ?? '', result)), ...(kept ? [kept] : [])],
    actions: [...(retry.length ? [{ id: 'retry', label: t('重试') }] : []), { id: 'ok', label: t('知道了'), primary: true }],
    cancelId: 'ok',
  });
  if (choice === 'retry') void undoBatch(column, batch, op, items, retry);
}

/* ---------------- 移到另一栏 ---------------- */

/** 移到另一栏的那个文件夹的叫法：栏名 › 子文件夹 */
const placeSaid = (to: BatchPlace) => `${workspaceStore.get().folders[to.column]?.name ?? ''}${to.dir ? ` › ${to.dir.split('/').join(' › ')}` : ''}`;

async function acrossRun(set: BatchSet, to: BatchPlace) {
  const from = set.column;
  const where = placeSaid(to);
  let plan: api.BatchAcrossPlan;
  try { plan = await whileReading(api.folderBatchAcrossPlan(from, set.picks.map(pick => pick.item), to.column, to.dir)); } catch (error) { fail(error); return; }
  const live = plan.items.filter(item => !item.covered && item.verdict === 'ok');
  if (!live.length) { await nothingToDo(plan, t('这几项都没法移动'), null); return; }
  const many = live.length > 1;
  // 别的文档里有链接指向它们：照单项问（askLinks，和同一个文件夹里移动一样：只移动文件 / 一并更新，说明里多一个改前改后的例子）
  let links: 'update' | 'keep' | undefined;
  if (plan.ask === 'links') {
    const found = plan.impact.links;
    const choice = await askLinks(found, 'move', many, { where, wikis: found.wikis, left: found.left, sample: found.sample });
    if (!choice) return;
    links = choice;
  }
  // 移到另一栏：显示着的页面先离开（和单项跨栏一样，再加分屏的另一栏）；焦点栏的视图记下，跟到新地址时照旧
  const face = navStore.get().current?.face ?? null;
  const focused = await leaveInside(set);
  let folder: 'with' | 'without' | undefined; // 页面的子页面文件夹里混着别的文件（docs/folders.md「Subpages」）：先问一次
  if (plan.mixed?.length) {
    const chosen = await askMixed(plan.mixed[0], 'move');
    if (!chosen) return;
    folder = chosen;
  }
  const run = (options: { links?: 'update' | 'keep' }) => watched(from, 'across', live.length, api.folderBatchAcrossRun(plan.batch, { ...options, ...(folder ? { folder } : {}) }), () => api.folderBatchAcrossStatus(plan.batch), () => api.folderBatchAcrossCancel(plan.batch));
  let ran: api.BatchAcrossRan;
  try {
    ran = await run(links ? { links } : {});
    if (ran.ask === 'links') {
      // 预检以后有别的文档新链接到了它们（服务器在执行前又算了一遍）：再问一次
      const choice = await askLinks(ran, 'move', many, { where, wikis: ran.wikis, left: ran.left, sample: ran.sample });
      if (!choice) return;
      links = choice;
      ran = await run({ links: choice });
    }
  } catch (error) { reloadLevels(from); fail(error); return; }
  if (ran.ask) return;
  if (set.picked) stopPicking();
  learnFolderDocs(to.column, null, ran.docs);
  // 焦点栏开着的是移过去的一篇：标签页跟到新地址（文档的 id 不变，前缀换成新文件夹的），在读回原文件夹那一层之前（和单项跨栏一样）
  const moved = focused ? ran.docs.find(doc => focused === `~${from}/${doc.id}`) : null;
  if (moved) await openReport(`~${to.column}/${moved.id}`, { skipGuard: true, push: false, face });
  revealFolderDoc(to.column, to.dir);
  reloadLevels(from);
  reloadLevels(to.column);
  await refreshWorkspace(); // 收藏里的条目跟着换了前缀
  const items = itemsOf(plan);
  const name = (key: string) => items.get(key)?.name ?? '';
  const { done, left, refused } = sorted(ran.results, plan);
  const copied = ran.results.reduce((sum, result) => sum + (result.copied?.length ?? 0), 0);
  // 一并更新时没能更新的文档（正被改、读不了、太大……）；服务器的 missed 里也有网页的名字，网页在「改不了的几类」里另说，不重复数（missedBesidesPages）
  const missed = missedBesidesPages(ran.missed, links === 'update' ? ran.left?.pages ?? 0 : 0);
  const after = acrossAfterLines(ran, links, many);
  const unseen = linksUnseenSaid({ ...plan.impact.links, reading: ran.reading });
  const notes = [
    ...ran.results.filter(result => result.state === 'done' && result.kept).map(result => t('{0}：{1}', name(result.key), result.kept === 'changed' ? t('原来的文件在移动期间被改过，留在了原处，两边各有一份') : t('原来的没能全部删掉，剩下的留在原处'))),
    ...(copied ? [t('一起复制了 {0} 个附件到新位置旁边的 assets/', copied)] : []),
    ...(refused.length ? [t('{0} 项不能移动，没有动', refused.length)] : []),
    ...(unseen ? [unseen] : []),
    ...(ran.unasked ? [t('有 {0} 处链接没问过就断开了：{1}', ran.unasked.count, ran.unasked.more ? t('{0} 等', ran.unasked.names.join(t('、'))) : ran.unasked.names.join(t('、')))] : []),
    ...after,
  ];
  // 最后一句：问过一并更新的教怎么改回来，其余的照旧只说不能撤销
  const lastly = acrossUndoSaid(links) ?? t('移到另一个文件夹的不能撤销');
  if (!left.length) {
    const one = done.length === 1 ? name(done[0].key) : null;
    // 移进那一栏一页的同名文件夹（S3）：说成了那一页的子页面
    const page = pageWord(to.column, to.dir);
    const said = page !== null
      ? missed
        ? (one !== null ? t('已成为「{0}」的子页面；{1} 篇文档里的链接没能更新', page, missed) : t('{0} 项已成为「{1}」的子页面；{2} 篇文档里的链接没能更新', done.length, page, missed))
        : (one !== null ? t('已成为「{0}」的子页面', page) : t('{0} 项已成为「{1}」的子页面', done.length, page))
      : missed
        ? (one !== null ? t('已移至 {0}；{1} 篇文档里的链接没能更新', `${where}/`, missed) : t('已把 {0} 项移至 {1}；{2} 篇文档里的链接没能更新', done.length, `${where}/`, missed))
        : (one !== null ? t('已移至 {0}', `${where}/`) : t('已把 {0} 项移至 {1}', done.length, `${where}/`));
    const kept = ran.results.some(result => result.kept);
    // 移到另一栏的没有撤销（和单项一样，计划 D8），照实说
    toast(said, { detail: [...notes, lastly].join(t('；')), duration: kept || after.length > 1 ? 9000 : 7000, ...(kept ? { tone: 'error' as const } : {}) });
    return;
  }
  const choice = await choose({
    title: done.length ? t('移好了 {0} 项，有 {1} 项没有移动', done.length, left.length + refused.length) : t('这 {0} 项没有移动', left.length + refused.length),
    message: lastly,
    items: [...left.map(result => lineOf(name(result.key), result)), ...(missed ? [t('{0} 篇文档里的链接没能更新：{1}', missed, namesSaid(ran.missed ?? []))] : []), ...notes],
    actions: [{ id: 'retry', label: t('重试失败的') }, { id: 'ok', label: t('知道了'), primary: true }],
    cancelId: 'ok',
  });
  if (choice === 'retry') later(() => movePicks(retrySet(set, plan, left.map(result => result.key)), to));
}

/* Delete、Backspace（Mac 上 ⌘⌫）在侧栏里一行选中的行上（features/sidebar/usePick.tsx）：选中的移到回收站，一项也先确认（计划 D16：按键比点菜单容易误按），
   state/selection.ts 留的口子 */
setTrashPicked(() => {
  const set = pickedSet();
  if (set) void trashPicks(set, { confirm: true });
});

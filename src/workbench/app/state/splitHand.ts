import { t } from '../../../shared/i18n/index.mjs';
import { fileOfEntry } from '../../../shared/project-id.mjs';
import { toast } from '../components/Toast';
import { settled } from '../lib/store';
import type { SessionConnection } from '../session/connection';
import { paneFrame } from '../session/frames';
import { CLOSE_WITHIN, downloadWords, handOver } from '../session/guard';
import { PANE_IDS, paneConnection, paneState, paneStore, waitForPane, type PaneId } from '../session/panes';
import type { Reply, SaveReceipt } from '../session/protocol';
import { docSessionsStore, handing, swapWords, type HandView } from './doc-sessions';
import { navStore, type Current } from './navigation';
import { otherSlot, splitStore } from './split';
import { identityOf, tabKey } from './tabs';

/**
 * 分屏里同一个文件的两种视图并排（文档视图和源码、表格和原文，SV6）时，两栏都能编辑、实时同步（split-live，用户 2026-12-16 第 43、44 条；
 * docs/workbench.md「Split view, the writer follows the focus」）。同一时间只有一栏写这个文件：焦点栏写，另一栏跟着（follow）：它不写自己的，
 * 文件每次写进去它都照文件显示（编辑页照常取进、表格照常重读、源码页照常读进）。页面上不说哪一栏在写，没有「在这里编辑」那一行：读者点哪一栏、
 * 焦点到哪一栏，那一栏就写（换的那一下没有提示）。
 * - 页面的角色：会话命令 split-role（{ role: 'follow' }，{ role: 'write', version }），只发给列出了它的页面（ready 的 commands：编辑页、能编辑的
 *   源码页（text-view：config.editable 的 Markdown 源码、CSV/JSONL 原文）、表格页）；后台载入的页面先照 iframe 的 data-split-role 定
 *   （splitRoleFor，ReportView makeFrame），连上以后照这里的再说一次。
 * - 换写的那一栏（焦点到了跟着的那一栏，或者它的页面说读者按下、按键、聚焦了：会话的 edit-here，src/editor/page/split-follow.mjs）：
 *   1. 在写的那一栏先交出还在等的修改（session/guard.ts handOver 只问那一栏：prepare-close 带 hold，页面不收摊；在途的批次等它写进）。
 *      等写盘时仍由原栏独占编辑，点回去也能打字。最后短暂挡住操作（inert），再问一次确认没有新字遗漏，直到它回答了跟着为止。
 *   2. 照回执：written、nothing（字都在文件里）才换；stored、held、unstored 不换：提示条在点的那一栏下面说为什么（doc-sessions.ts swapWords，
 *      能下载的给「下载成文件」），点的那一栏接着跟着（它的页面把点进去以后打的字说出来，不写），在写的那一栏接着写（stuck：读者在那一栏再按一下、
 *      按一个键才再试，不照焦点一直试）。原来那一栏本来就不在编辑时（它自己只读）没有字可交，照样换。
 *   3. 先叫原来那一栏跟着（等它回答：它在频道上说自己跟着了，源码页的闸门才不把它算成开着的编辑页），再叫点的那一栏写（version：回执里的版本，
 *      它先照这个版本显示文件、再写，点进去以后打的字放进光标处）。原来那一栏这次交接里写过（第一次的回执是 written、stored，或最后的是 written：
 *      guard.ts 的 wrote），或者刚写过（回执的 sent：它最后一次写发出的时候，RECENT 以内）时带 written 和 since（那一次写发出的时候，不知道的用
 *      交接开始的时候）：那一次写的消息可能还没到点的那一栏，编辑页先等 since 以后的消息（最多 1 秒）、照它取进，免得读者的字先放进旧的那一段、
 *      再和刚写进去的撞成卡片。点的那一栏正在重新显示（它的页面说 reloading）：它后台载入的新页面连上以后照这里的再叫一次写，读者在旧页面里打的字
 *      由旧页面交给新页面（src/editor/page/split-follow.mjs carryTyped；ReportView 这期间不把跟着的旧页面设成 inert）。
 * - 不再并排（另一栏关了、换了别的、取消分屏）、另一栏的页面不参加（没列出 split-role：Gallery 文档、普通网页的源码只读）：跟着的那一栏写回来
 *   （version 没有：它自己照文件）。
 * - 换焦点（state/splitNav.ts focusPane）先写 splitStore 再写 navStore，中间那一刻两个槽显示的是同一个目标：几个 store 都写完了再看
 *   （lib/store.ts settled）。一次只看一遍（running），看的时候又变了的看完再看一遍。
 */

type Role = 'write' | 'follow';

/** 那一栏显示着的目标：焦点栏的是 current，另一栏的是 other.target；那一栏没在显示时 null */
function shownIn(pane: PaneId): Current | null {
  const split = splitStore.get();
  if (split.focus === pane) return navStore.get().current;
  return split.other?.pane === pane ? split.other.target : null;
}
const faceOf = (target: Current) => (target.kind === 'document' ? target.face ?? null : null);
const viewOf = (target: Current) => (faceOf(target) ?? 'document') as HandView;

/** pane 那一栏和另一栏显示着同一个文件的两种视图时，另一栏显示的；不是时 null */
function besideOf(pane: PaneId): Current | null {
  if (!splitStore.get().other) return null;
  const here = shownIn(pane);
  const there = shownIn(otherSlot(pane));
  if (here?.kind !== 'document' || there?.kind !== 'document') return null;
  return identityOf(here) === identityOf(there) && faceOf(here) !== faceOf(there) ? there : null;
}
const fileOf = (target: Current | null) => (target?.kind === 'document' ? fileOfEntry(target.slug) ?? target.slug : null);

/** 那一栏的页面连着、列出了 split-role */
const takesPart = (pane: PaneId) => {
  const state = paneState(pane);
  return Boolean(paneConnection(pane)) && state.connected && state.commands.includes('split-role');
};

/** 换不过去时留着写的那一栏（见上 2.）：读者在点的那一栏再按一下、按一个键（edit-here）再试，焦点回到在写的那一栏时也不再记 */
let stuck: { file: string; writer: PaneId } | null = null;

/** 这一栏要的角色：并排、两边都参加时焦点栏写（换不过去时留着的那一栏写），另一栏跟着；不然写 */
function wanted(pane: PaneId): Role {
  const there = besideOf(pane);
  const here = shownIn(pane);
  if (!there || !here) return 'write';
  const file = fileOf(here);
  if (stuck && stuck.file === file) return stuck.writer === pane ? 'write' : 'follow';
  return splitStore.get().focus === pane ? 'write' : 'follow';
}

/**
 * 报告区载入 key（标签的键）的页面到 pane 那一栏时 iframe 的 data-split-role（ReportView makeFrame）：那一栏显示的就是它、要跟着、另一栏的页面
 * 参加时 'follow'（页面一开始就跟着：不写自己的，src/editor/page/split-follow.mjs roleGiven），不然 null
 */
export function splitRoleFor(pane: PaneId, key: string): 'follow' | null {
  const here = shownIn(pane);
  if (!here || here.kind !== 'document' || tabKey(here) !== key) return null;
  return wanted(pane) === 'follow' && takesPart(otherSlot(pane)) ? 'follow' : null;
}

/** 每个连接说过的角色；没说过的照它的 iframe 开始时的（data-split-role） */
const told = new WeakMap<SessionConnection, Role>();
function roleNow(pane: PaneId): Role {
  const conn = paneConnection(pane);
  const said = conn ? told.get(conn) : undefined;
  if (said) return said;
  return paneFrame(pane)?.getAttribute('data-split-role') === 'follow' ? 'follow' : 'write';
}

/**
 * 叫那一栏的页面换角色（iframe 上的 data-split-role 跟着改：它之后重新载入的那一页一开始就照它）；页面回答了。written：叫它写时，另一栏刚交出的
 * 回执是 written（交的时候写进了文件），since 是这一次交接开始的时候：那一次写的消息可能还在路上，编辑页先等 since 以后的消息、照它取进，再放读者打的字
 */
async function tell(pane: PaneId, role: Role, version: unknown = null, written = false, since = 0): Promise<Reply> {
  const conn = paneConnection(pane);
  const frame = paneFrame(pane);
  if (role === 'follow') frame?.setAttribute('data-split-role', 'follow');
  else frame?.removeAttribute('data-split-role');
  if (!conn) return { ok: false, reason: 'gone' };
  told.set(conn, role);
  return conn.command('split-role', role === 'write' ? { role, version, written, since } : { role }, 5000).catch((): Reply => ({ ok: false, reason: 'gone' }));
}

/** 不换时说一句（在点的那一栏下面），能下载的给「下载成文件」 */
function sayWhy(receipt: SaveReceipt, from: HandView, to: HandView, pane: PaneId) {
  const words = swapWords(receipt, from, to);
  const text = receipt.text;
  toast(words, text ? { tone: 'error', action: t('下载成文件'), onAction: () => downloadWords(text, receipt.name ?? 'text.txt'), duration: 30000, pane } : { tone: 'error', duration: 8000, pane });
}

/** 那一栏最后一次写发出以后这么久以内（毫秒），它的消息可能还没到点的那一栏（swap 的 written） */
const RECENT = 3000;

/** 并排的两栏换写的那一栏（见上）：from 在写，to 要写 */
async function swap(from: PaneId, to: PaneId) {
  const writer = shownIn(from);
  const claimer = shownIn(to);
  if (!writer || !claimer) return;
  const file = fileOf(claimer);
  if (!file) return;
  const frame = paneFrame(from);
  const fromView = viewOf(writer);
  const toView = viewOf(claimer);
  // 写入那一栏正在重新显示（文件变了：后台载入的那一页换上来以前，旧的那一页不接操作、不再保存）：等新的那一页连上（那一栏的会话变了，
  // 再看一遍：它一开始就跟着，先交出它从崩溃缓冲里放回的字）；点的那一栏的页面接着等（打的字先存着，CLAIM_FOR 内没等到就说出来）
  if (!frame || frame.inert) return;
  handing(file);
  const started = Date.now();
  const state = paneState(from);
  const editing = state.flags.editing !== false;
  const owner = paneConnection(from);
  const current = () => paneFrame(from) === frame && paneConnection(from) === owner && fileOf(shownIn(from)) === file && besideOf(to) !== null;
  let locked = false;
  const usable = () => {
    if (locked && frame.isConnected) frame.inert = false;
    locked = false;
  };
  let reloading: { old: SessionConnection | null; version: unknown; written: boolean; since: number } | undefined;
  try {
    // 先让原栏交出在途的修改，慢保存期间仍由它写。另一栏照常暂存输入，不能凭这次回执开始写。
    // 最后一键的 pending 消息可能比另一栏的按下晚到，不能凭工作台上一帧的标记决定是否先写盘。
    const pairedSource = fromView === 'source' || toView === 'source';
    const first = pairedSource && editing && !state.flags.offline ? await handOver(file, toView, CLOSE_WITHIN, { pane: from }) : null;
    if (first && (!current() || frame.inert)) return;
    const canPass = (outcome: SaveReceipt['outcome']) => outcome === 'written' || outcome === 'nothing';
    // 锁住后必须重新核对，第一次等盘时用户可能已经点回来又写了字。失败的回执原样处理，两次共用一个超时。
    let hand = first;
    if (!first || canPass(first.receipt.outcome)) {
      frame.inert = true;
      locked = true;
      const left = first ? Math.max(1, CLOSE_WITHIN - (Date.now() - started)) : CLOSE_WITHIN;
      hand = await handOver(file, toView, left, { pane: from });
    }
    if (!hand || !current()) return;
    if (hand.asked && editing && !canPass(hand.receipt.outcome)) {
      sayWhy(hand.receipt, fromView, toView, to);
      stuck = { file, writer: from };
      void tell(to, 'follow');
      return;
    }
    await tell(from, 'follow');
    // 它已经跟着了：马上又能操作（读者点回去就是新的一次要写，排在这一次后面：look 的 running、again）
    usable();
    if (!current()) return;
    // 那一栏这次交接里写过（在等的、在途的），或者刚写过（sent：最后一次写发出的时候，几秒以内）：那一次写的消息可能还没到点的那一栏，
    // 编辑页先等 since（那一次写发出的时候，不知道的用这次交接开始的时候）以后的消息、照它取进，再放读者的字
    const sent = hand.sent || first?.sent || 0;
    const written = Boolean(hand.wrote || first?.wrote) || (sent > 0 && started - sent < RECENT);
    const since = written && sent > 0 ? Math.min(sent, started) : started;
    const old = paneConnection(to);
    const said = await tell(to, 'write', hand.receipt.version ?? null, written, since);
    if (said.reason === 'reloading') reloading = { old, version: hand.receipt.version ?? null, written, since };
  } finally {
    handing(null);
    usable();
  }
  // 点的那一栏正在重新显示（它的页面说 reloading：另一栏刚写进去的改了它的块）：等它后台载入的新页面换上来再叫它写（读者在旧页面里打的字由旧页面
  // 交给它，它照它们的光标放进去）。这一遍看完以前不看下一遍（running）：读者这期间又点回了另一栏的，等这里的字写进了再换
  if (reloading !== undefined) await writeOnceShown(to, reloading);
}

/** 重新显示的那一栏换上新页面最多等这么久（毫秒） */
const NEW_PAGE_WITHIN = 8000;
/**
 * pane 那一栏的新页面（不再是 old）连上了：照那一次交接叫它写（written、since：先等另一栏那一次写的消息、取进，再放旧页面交给它的字；它一开始就跟着，
 * ReportView again 的 live）。读者这期间又点了另一栏的也叫：那些字是在这一栏打的，先写进去，下一遍再照焦点换（这一栏交出、另一栏写）
 */
async function writeOnceShown(pane: PaneId, { old, version, written, since }: { old: SessionConnection | null; version: unknown; written: boolean; since: number }) {
  const shown = await waitForPane(pane, state => state.connected && paneConnection(pane) !== old, NEW_PAGE_WITHIN);
  if (!shown || paneConnection(pane) === old || !takesPart(pane) || besideOf(pane) === null) return;
  await tell(pane, 'write', version, written, since);
}

let running = false;
const finished: Array<() => void> = [];
let again = false;
async function look() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      await lookOnce();
    } while (again);
  } finally {
    running = false;
    for (const done of finished.splice(0)) done();
  }
}

/**
 * 退出并排的源码前，焦点已经给原文。等这次交接（包括点另一栏时在途的那次）结束再拆源码。
 * 留在浏览器、冲突、没有回执时 swap 已经解释过，保留两栏。原文还在载入、两栏没能交接时单独问源码。
 */
export async function sourceReleased(pane: PaneId) {
  await look();
  if (running) await new Promise<void>(done => finished.push(done));
  const source = shownIn(pane);
  if (!source?.face || !besideOf(pane) || splitStore.get().focus === pane) return false;
  if (stuck?.writer === pane) return false;
  if (roleNow(pane) === 'follow' || paneState(pane).flags.editing === false) return true;
  const hand = await handOver(source.slug, 'document', CLOSE_WITHIN, { pane });
  if (!hand.asked || hand.receipt.outcome === 'written' || hand.receipt.outcome === 'nothing') return true;
  sayWhy(hand.receipt, source.face, 'document', otherSlot(pane));
  return false;
}

async function lookOnce() {
  // 换视图正在交接（state/handoff.ts）：它换完了那一栏显示的就变了，到时候再看
  if (docSessionsStore.get().handing !== null) return;
  if (stuck) {
    // 焦点回到了留着写的那一栏、或者不再并排：不再记
    const writer = shownIn(stuck.writer);
    if (!writer || fileOf(writer) !== stuck.file || !besideOf(stuck.writer) || splitStore.get().focus === stuck.writer) stuck = null;
  }
  const pair = PANE_IDS.filter(pane => besideOf(pane) !== null);
  if (pair.length === 2) {
    // 两边都连上才定；有一边不参加（它的页面没有 split-role）就当没并排
    const connected = pair.every(pane => paneState(pane).connected && paneConnection(pane));
    if (!connected) return;
    if (pair.every(takesPart)) {
      const writer = pair.find(pane => wanted(pane) === 'write');
      const follower = pair.find(pane => wanted(pane) === 'follow');
      if (!writer || !follower) return;
      if (roleNow(follower) === 'write') return void (await swap(follower, writer));
      if (roleNow(writer) === 'follow') await tell(writer, 'write', null);
      return;
    }
  }
  // 收栏后旧 iframe 可能还没卸载。只能把写权限交还给仍显示原文件的那一栏。
  for (const pane of PANE_IDS) {
    if (shownIn(pane)?.slug === paneState(pane).slug && takesPart(pane) && roleNow(pane) === 'follow') await tell(pane, 'write', null);
  }
}

/**
 * pane 那一栏跟着的页面说读者要在这里写（会话的 edit-here：按下、按键、聚焦，src/editor/page/split-follow.mjs）：不再记换不过去的那一次，再看一遍。
 * 这一栏显示的不是文档、不并排时什么都不做（跟着的页面照下一遍写回来）
 */
export function editHere(pane: PaneId): void {
  const here = shownIn(pane);
  if (here?.kind !== 'document') return;
  if (stuck && stuck.file === fileOf(here)) stuck = null;
  void look();
}

let started = false;
/** 开始看（报告区挂上时，ReportView）；只开一次（见上：几个 store 都写完了再看） */
export function watchSplitRoles() {
  if (started) return;
  started = true;
  const soon = settled(() => void look());
  splitStore.subscribe(soon);
  navStore.subscribe(soon);
  docSessionsStore.subscribe(soon);
  for (const pane of PANE_IDS) paneStore(pane).subscribe(soon);
}

import { createViewSessions } from '../../../shared/view-sessions.mjs';
import type { Store } from '../lib/store';
import type { PaneId } from '../state/split';
import type { SessionConnection, SessionSnapshot } from './connection';
import { IDLE, type Reply } from './protocol';

/**
 * 每栏一个会话（分屏 SV2，docs/workbench.md「One session for each pane」）：窗口的报告区可以有两栏（槽 a、b，SV3 起），每栏显示着一个页面、
 * 连着它自己的会话（connection.ts），状态各存一份（paneStore）。正在用的那一栏是焦点栏（focusedPane）：sessionStore 是它那一份的门面
 * （镜像，焦点换了就整份换成新焦点栏的），顶栏、标题、状态、快捷键这些照旧读 sessionStore，就是读焦点栏。
 * 单栏时只有 a，焦点一直在 a：和以前的 sessionStore 逐字一样（attachSession、detachSession 不给 pane 就是焦点栏）。
 * 异步的动作（复制批注、保存、换图标……）在发起时绑定那一栏的连接（bindFocused、bindPane 的句柄）：焦点换走以后命令照样发给原来那一栏；
 * 那一栏的页面换了（重新显示、换了文档、页面自己卸载），句柄就回 gone，不发给新页面。
 * 两栏是 shared/view-sessions.mjs 的视图（createViewSessions 的一个实例，视图 a、b 先建好；多宿主 H18 panes-on-core）：每栏的 store、
 * 门面、挂上摘下、代次、句柄、等状态都是它的，这里只把它说成工作台的名字（键叫 slug，没有页面的状态是 NO_SESSION，句柄的 view、key 叫 pane、slug）
 */

/** 栏的槽：a、b 是固定的 DOM 槽（.report-view[data-pane]），不表示左右（类型就是分屏内核 state/split.ts 的；这里只取类型，会话不带上分屏的模块） */
export type { PaneId };
export const PANE_IDS: readonly PaneId[] = ['a', 'b'];

/** 一栏显示着的页面的会话状态（工作台据此显示状态、决定能否离开）；slug 是页面的键（文档的条目、自定义页的 @<slug>） */
export interface SessionState extends SessionSnapshot { slug: string | null }

/** 没有页面的那一栏的状态 */
export const NO_SESSION: SessionState = { slug: null, connected: false, commands: [], flags: IDLE };

/** 这一栏（给的状态；默认焦点栏的）有修改还没保存（在等停顿，或正在保存） */
export const isPending = (s: SessionState = sessionStore.get()) => s.connected && (s.flags.pending || s.flags.saving);

/** 页面在会话里说过的文件版本（文本页的光标、选区带着它，text-view/place.mjs）；没说时 null */
const versionOf = (s: SessionState) => s.focus?.caret?.version ?? s.focus?.selection?.version ?? null;

/** view-sessions 的视图句柄（bind），这里用到的那几样 */
interface ViewHandle {
  readonly key: string | null;
  readonly version: string | null;
  alive(): boolean;
  state(): SessionState;
  can(name: string): boolean;
  command(name: string, fields?: object, timeout?: number): Promise<Reply>;
  waitFor(test: (s: SessionState) => boolean, timeout: number): Promise<boolean>;
}
/** view-sessions 的视图（createViewSessions），这里用到的那几样；不给栏的就是焦点栏 */
interface PaneViews {
  readonly facade: Store<SessionState>;
  focused(): PaneId;
  focus(id: PaneId): void;
  state(id?: PaneId): SessionState;
  store(id?: PaneId): Store<SessionState>;
  connection(id?: PaneId): SessionConnection | null;
  shown(): PaneId[];
  attach(id: PaneId, key: string, conn: SessionConnection, options: { keepPrevious: boolean }): void;
  detach(id: PaneId, options: { key?: string; keep: boolean }): void;
  anyPending(): boolean;
  waitFor(id: PaneId, test: (s: SessionState) => boolean, timeout: number): Promise<boolean>;
  bind(id: PaneId): ViewHandle;
}

/** createViewSessions 的选项（view-sessions.mjs 是 JavaScript，它的类型照默认值推，这里照工作台的说） */
interface PaneViewsOptions {
  views: PaneId[];
  empty: SessionState;
  stateOf(snapshot: SessionSnapshot, slug: string): SessionState;
  pending(s: SessionState): boolean;
  versionOf(s: SessionState): string | null;
}
const makeViews = createViewSessions as unknown as (options: PaneViewsOptions) => PaneViews;

/** 两栏：视图 a、b（a 先建，焦点在 a），状态是页面的快照加上它的键（slug） */
const views = makeViews({
  views: [...PANE_IDS],
  empty: NO_SESSION,
  stateOf: (snapshot, slug) => ({ ...snapshot, slug }),
  pending: s => isPending(s),
  versionOf,
});

/** 焦点栏的会话状态（门面）：焦点栏那一份的镜像 */
export const sessionStore: Store<SessionState> = views.facade;

/** 焦点栏的槽 */
export const focusedPane = (): PaneId => views.focused();

/**
 * 焦点换到这一栏（SV4 的 focusPane 调）：门面整份换成它的状态。只换会话，不碰页面（切焦点不离开）
 */
export function focusSession(id: PaneId) {
  views.focus(id);
}

/** 一栏的状态（不给就是焦点栏） */
export const paneState = (id: PaneId = focusedPane()): SessionState => views.state(id);

/** 一栏的状态的 store（订阅它，看那一栏的变化；不给就是焦点栏） */
export const paneStore = (id: PaneId = focusedPane()): Store<SessionState> => views.store(id);

/** 一栏挂着的会话；没有时 null */
export const paneConnection = (id: PaneId = focusedPane()): SessionConnection | null => views.connection(id);

/** 挂着会话的栏，焦点栏在前 */
export const panesShown = (): PaneId[] => views.shown();

/**
 * 让 conn 成为那一栏（不给就是焦点栏）显示着的页面的会话；那一栏原来的断开（dispose）。keepPrevious：原来的只摘下、不断开（ReportView 的热页：
 * 换标签时离开的那一页藏起来留着，换回来时它的会话再挂上；不再挂着的那段时间它说的状态不进这一栏）。
 * 挂上、摘下、页面断开（卸载，或框里载入了别的）各让那一栏的代次加一：绑定在之前的句柄不再认之后的页面（view-sessions attach）
 */
export function attachSession(slug: string, conn: SessionConnection, { pane: id = focusedPane(), keepPrevious = false }: { pane?: PaneId; keepPrevious?: boolean } = {}) {
  views.attach(id, slug, conn, { keepPrevious });
}

/** 摘下那一栏（不给就是焦点栏）显示着的页面的会话（给了 slug 时只在挂着的是它时）；keep：只摘下、不断开（attachSession 的 keepPrevious） */
export function detachSession(slug?: string, { pane: id = focusedPane(), keep = false }: { pane?: PaneId; keep?: boolean } = {}) {
  views.detach(id, { key: slug, keep });
}

/** 窗口里哪一栏有修改还没保存（关窗口、重新载入工作台时的 beforeunload 看它：App.tsx） */
export const anyPending = () => views.anyPending();

/** 这一栏（给的状态；默认焦点栏的）能不能回答这个命令 */
export const can = (name: string, s: SessionState = sessionStore.get()) => s.connected && s.commands.includes(name);

/** 等那一栏的状态满足条件（页面重新显示时会断开再重连）；超时 false */
export function waitForPane(id: PaneId, test: (s: SessionState) => boolean, timeout: number): Promise<boolean> {
  return views.waitFor(id, test, timeout);
}

/**
 * 绑定在发起时那一栏、那个页面上的句柄（bindFocused、bindPane）：异步的动作拿着它，焦点换走以后照样作用于发起的那一栏；
 * 那一栏换了页面（重新显示、换了文档、页面卸载）以后它不再活着（alive 假）：命令回 { ok: false, reason: 'gone' }，不发给新页面，waitFor 马上回假，
 * state 是没有页面的状态。绑定时那一栏没有页面：命令回 offline（和 sessionStore 的 command 一样）。
 * version：绑定时页面在会话里说过的文件版本（文本页的光标、选区带着它，text-view/place.mjs）；页面没说时 null。要比版本的调用方自己比
 */
export interface PaneHandle {
  readonly pane: PaneId;
  readonly slug: string | null;
  readonly version: string | null;
  alive(): boolean;
  state(): SessionState;
  can(name: string): boolean;
  command(name: string, fields?: object, timeout?: number): Promise<Reply>;
  waitFor(test: (s: SessionState) => boolean, timeout: number): Promise<boolean>;
}

/** 那一栏的句柄：view-sessions 的 bind，键说成 slug、视图说成 pane */
export function bindPane(id: PaneId): PaneHandle {
  const handle = views.bind(id);
  return {
    pane: id,
    slug: handle.key,
    version: handle.version,
    alive: handle.alive,
    state: handle.state,
    can: handle.can,
    command: handle.command,
    waitFor: handle.waitFor,
  };
}

/** 绑定在焦点栏（发起时的）上的句柄 */
export const bindFocused = (): PaneHandle => bindPane(focusedPane());

/**
 * 显示着 slug（文档的条目、自定义页的 @<slug>）的那一栏（焦点栏在前；连没连上都算）；哪一栏都没显示它时 null（分屏 SV8：从侧栏、对话框发起的、
 * 针对一篇文档的动作，发给显示着它的那一栏的页面，不是焦点栏的：换图标、字体与布局、恢复历史版本、演示前先存）。
 * 比的是那一栏状态里的 slug（页面说过的那一份），和以前一样
 */
export const paneShowing = (slug: string | null | undefined): PaneId | null => (slug ? panesShown().find(id => views.state(id).slug === slug) ?? null : null);

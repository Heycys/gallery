import { useEffect, useRef } from 'react';
import { buildRows, createTreeModel, levelOrder, listsAny, parentOf, shownLevels, viewByDefault, waitsAt, type TreeModel } from '../../../shared/tree-rows.mjs';
import { createStore, useStore } from '../lib/store';
import { sessionStore } from '../session/sessionStore';
import { folderKey, foldersStore, levelSlots, loadEntries, loadLevel, revealFolderDoc, trashingAt, trashingStore } from './folders';
import { columnWindows } from './columnWindow';
import * as api from '../workspace/api';
import { currentEntry, navStore } from './navigation';
import { allFilesByDefault, allFilesOf, setExpandedKey, treeStore } from './tree';

/**
 * 本地文件夹一栏的行模型（文件树第 ④ 步前半，0.5.2；docs/workbench.md「Local folder columns」）：
 * 这一栏从上到下画出来的行，按读到的层（state/folders.ts 的 levels，「全部文件」时是 entries）、展开状态和「文档 / 全部文件」（state/tree.ts）、
 * 正在移到回收站的（trashingStore）、读了一阵还没有一行的层（lateStore）、打开着的那一篇的多维表格（sessionStore）算出来（纯函数在 src/shared/tree-rows.mjs，单元测试 tests/unit/tree-rows.mjs）。
 * 这一栏就是按它一行一行画的（0.5.2 文件树 ④ 的扁平行，SidebarFolder.tsx ColumnRows：useColumnModel 订阅这几样，useColumnLevels 读展开了还没读到的层）；
 * 多选（Shift 连选、全选、↑ ↓、选中的文件夹盖住里面的、灰着的原因：state/selection.ts）、拖动（落在哪一层、排第几、能不能放：useTreeDnd.ts）
 * 和定位（revealRow）都读它，不读页面上的行；页面上的行只用来知道指针在哪一行上、把焦点和滚动交给那一行（0.5.2 文件树 ⑤ 起一栏超过 300 行时只画看得见的几行：
 * 没画着的行按模型里的位置滚过去，features/sidebar/columnWindow.ts）。
 * 一栏一份，按这几样各自的对象记着（一层重新读到、展开或收起、开始或结束删除、多维表格变了，才是新的对象）：它们没变时不重算，滚动从不重算
 */

interface Kept {
  all: boolean;
  levels: unknown;
  expanded: unknown;
  trashing: unknown;
  late: unknown;
  db: unknown;
  dbDoc: string | null;
  model: TreeModel;
}
const kept = new Map<string, Kept>();

/** 打开着的那一篇是这一栏里的文档、页面连着时，它的多维表格（SidebarDatabases.tsx useDatabaseRows：这一行下面列的那几行） */
function databasesOf(column: string) {
  const s = sessionStore.get();
  const prefix = `~${column}/`;
  if (!s.slug || !s.slug.startsWith(prefix) || !s.connected || !s.databases?.length) return { list: null, doc: null };
  return { list: s.databases, doc: s.slug.slice(prefix.length) };
}

/** column 那一栏按 all（「全部文件」或「文档」）算出的行 */
function rowsOf(column: string, all: boolean, levels: unknown, expanded: Record<string, true>, trashing: ReturnType<typeof trashingStore.get>, databases: { doc: string; keys: string[] } | null) {
  return buildRows({
    view: all ? 'all' : 'documents',
    column,
    levels: (levels ?? {}) as Parameters<typeof buildRows>[0]['levels'],
    expanded,
    databases,
    hidden: path => trashingAt(trashing, column, path),
    late: dir => Boolean(lateStore.get()[column]?.[lateKey(all, dir)]),
  });
}

/**
 * 「正在读取文件夹…」什么时候说（0.5.4）：一层画着（第一层、展开着的）、还在读、一行都没有（tree-rows.mjs waitsAt），过了 LATE_AFTER 才说一句；
 * 之前什么都不画，读到了就不说了。栏 → 视图和层（lateKey）
 */
const LATE_AFTER = 800;
const lateStore = createStore<Record<string, Record<string, true>>>({});
const lateKey = (all: boolean, dir: string) => `${all ? 'all' : 'documents'}:${dir}`;
const lateTimers = new Map<string, number>();
function watchLate(column: string, model: TreeModel, all: boolean) {
  const read = foldersStore.get();
  const levels = (all ? read.entries[column] : read.levels[column]) ?? {};
  const waiting = new Set(shownLevels(model.rows).filter(({ dir }) => waitsAt((levels as Record<string, Parameters<typeof waitsAt>[0]>)[dir], dir === '')).map(({ dir }) => lateKey(all, dir)));
  endLate(column, waiting);
  for (const key of waiting) {
    const id = `${column}\n${key}`;
    if (lateTimers.has(id) || lateStore.get()[column]?.[key]) continue;
    lateTimers.set(id, window.setTimeout(() => {
      lateTimers.delete(id);
      lateStore.set(s => ({ ...s, [column]: { ...s[column], [key]: true } }));
    }, LATE_AFTER));
  }
}
/** column 那一栏里不再等着的层（不在 waiting 里的）：不数了，说着的那一句收起来 */
function endLate(column: string, waiting: ReadonlySet<string> = new Set()) {
  for (const [id, timer] of lateTimers) if (id.startsWith(`${column}\n`) && !waiting.has(id.slice(column.length + 1))) { clearTimeout(timer); lateTimers.delete(id); }
  const own = lateStore.get()[column];
  if (!own || Object.keys(own).every(key => waiting.has(key))) return;
  lateStore.set(s => ({ ...s, [column]: Object.fromEntries(Object.keys(own).filter(key => waiting.has(key)).map(key => [key, true as const])) }));
}

/** column 那一栏（文件夹 id）的行模型：画着的那一种（drawnAllOf：刚换过去、新的那一种还没读好时是原来的） */
export function columnModel(column: string): TreeModel {
  const tree = treeStore.get();
  const all = drawnAllOf(column);
  const read = foldersStore.get();
  const levels = all ? read.entries[column] : read.levels[column];
  const trashing = trashingStore.get();
  const late = lateStore.get()[column];
  const { list, doc } = databasesOf(column);
  const before = kept.get(column);
  if (before && before.all === all && before.levels === levels && before.expanded === tree.expanded && before.trashing === trashing && before.late === late && before.db === list && before.dbDoc === doc) return before.model;
  const model = createTreeModel(rowsOf(column, all, levels, tree.expanded, trashing, list && doc ? { doc, keys: list.map(one => one.key) } : null),
    { unsettled: !all && Object.values((levels ?? {}) as Record<string, unknown>).some(level => Boolean(level && typeof level === 'object' && 'unsettled' in level && level.unsettled)) });
  kept.set(column, { all, levels, expanded: tree.expanded, trashing, late, db: list, dbDoc: doc, model });
  return model;
}

/*
 * 换「文档 / 全部文件」时先画哪一种（docs/workbench.md「Local folder columns」；用户 2026-12-21：刷新后第一次点「其他文件」，侧栏闪一下，第二次不闪）。
 * 原来一换就按新的那一种画：它的层还没读过（刷新后第一次）时，整栏先缩成一句「正在读取文件夹…」，读到第一层再撑开，展开着的文件夹读到再撑开一次，
 * 下面的栏跟着上下跳；第二次那几层已经读过，所以不闪。「隐藏文件」换回「文档」也一样（刷新时是「全部文件」的话，「文档」的层没读过）。
 * 现在：开关（state/tree.ts setAllFiles，栏底的按钮和栏菜单里的「显示全部文件」都是它）一变，这一栏画着、新的那一种要画的层（第一层和展开着的，shownLevels）
 * 有没读过的，就先照旧画原来的那一种（holdStore 记着），把那几层读好（读到、读不出来都算；展开着的文件夹读到以后露出来的下一层也读，一层只读一次），
 * 再一次换过去：整栏（行、栏底的按钮、迁移留下的那张卡片）在同一帧里换。读好之前又换回来的，直接不等了。收着、没画着的栏不先读，打开时照开关画。
 */

/** 正在换过去、新的那一种还没读好的栏：栏 → 还在画的那一种（true 是「全部文件」） */
const holdStore = createStore<Record<string, boolean>>({});
/** column 那一栏画的是不是「全部文件」：换过去、新的那一种还在读时是原来的那一种，别的时候就是开关 */
export const drawnAllOf = (column: string) => holdStore.get()[column] ?? allFilesOf(treeStore.get(), column);
/** 画着的栏（useColumnModel 挂着的）：栏 → 挂着几处 */
const drawing = new Map<string, number>();
/** 每一栏换了第几次：读好时还是这一次才换过去 */
const turns = new Map<string, number>();

/** column 那一栏按 all 画时，要画的层（第一层和展开着的）里还没读过的（没有，或者正在读） */
function unreadLevels(column: string, all: boolean) {
  const read = foldersStore.get();
  const levels = (all ? read.entries[column] : read.levels[column]) ?? {};
  const { list, doc } = databasesOf(column);
  const rows = rowsOf(column, all, levels, treeStore.get().expanded, trashingStore.get(), list && doc ? { doc, keys: list.map(one => one.key) } : null);
  return shownLevels(rows).filter(({ dir }) => {
    const level = (levels as Record<string, unknown>)[dir];
    return level === undefined || level === 'loading';
  });
}

/** 把 column 那一栏按 all 画时要画的层读好：读到一层以后露出来的展开着的下一层接着读，每一层只读一次（读不出来的不再读） */
async function readView(column: string, all: boolean) {
  const tried = new Set<string>();
  for (;;) {
    const unread = unreadLevels(column, all).filter(({ dir }) => !tried.has(dir));
    if (!unread.length) return;
    // 和 useColumnLevels 一样：「全部文件」里灰着的层安静地读（不先变成「正在读」）
    await Promise.all(unread.map(({ dir, dim }) => { tried.add(dir); return all ? loadEntries(column, dir, dim) : loadLevel(column, dir); }));
  }
}

const release = (column: string) => holdStore.set(s => {
  if (!(column in s)) return s;
  const rest = { ...s };
  delete rest[column];
  return rest;
});

/** column 那一栏的开关换成了 want，画着的是 now：新的那一种读好了（或者没画着、又换回了画着的那一种）就直接换，不然先留着 now，读好再换 */
function switched(column: string, want: boolean, now: boolean) {
  const turn = (turns.get(column) ?? 0) + 1;
  turns.set(column, turn);
  if (now === want || !drawing.get(column) || !unreadLevels(column, want).length) { release(column); return; }
  holdStore.set(s => (s[column] === now ? s : { ...s, [column]: now }));
  void readView(column, want).finally(() => { if (turns.get(column) === turn) release(column); });
}

// 开关是同步写的（setAllFiles），这里也同步接着：留着原来那一种在 React 按新开关重画之前就记好了
let treeSeen = treeStore.get();
treeStore.subscribe(() => {
  const now = treeStore.get();
  const before = treeSeen;
  treeSeen = now;
  if (now.scopes === before.scopes) return;
  for (const column of new Set([...Object.keys(before.scopes), ...Object.keys(now.scopes)])) {
    const was = allFilesOf(before, column);
    const want = allFilesOf(now, column);
    if (was !== want) switched(column, want, holdStore.get()[column] ?? was);
  }
});

/*
 * 读者没拨过「显示全部文件」的栏默认列什么（用户 2026-12-27：“如果文件夹里面没有gallery直接显示的文件，那么就默认打开显示全部文件夹”；docs/folders.md「All files」）：
 * 第一层读好时看一次（tree-rows.mjs viewByDefault）：「文档」列得出东西就是「文档」，一样也列不出来、磁盘上有别的文件就是「全部文件」；空文件夹先不定，
 * 有了东西再看。定了以后到下次载入侧栏都不变：列着「全部文件」时来了第一篇文档，那一栏不会在读者眼前换掉（文档在「全部文件」里也列着）。
 * 和层是同步写的、同步接着：「这里没有 Gallery 能打开的文件」那一句不会先闪一下
 */
const settledView = new Set<string>();
foldersStore.subscribe(() => {
  for (const [column, levels] of Object.entries(foldersStore.get().levels)) {
    const view = settledView.has(column) ? null : viewByDefault(levels['']);
    if (!view) continue;
    settledView.add(column);
    if (view === 'all') allFilesByDefault(column);
  }
});
/** column 那一栏还空着、列什么没定（也没拨过）：放进一个文档以外的文件，它就默认列「全部文件」 */
export function turnsToAll(column: string) {
  const root = foldersStore.get().levels[column]?.[''];
  return !settledView.has(column) && !treeStore.get().scopes[column] && Boolean(root && root !== 'loading' && !('error' in root) && !listsAny(root));
}

/** 画这一栏的组件用的「画的是不是全部文件」（drawnAllOf，变了就重画） */
export function useDrawnAll(column: string): boolean {
  const all = useStore(treeStore, s => allFilesOf(s, column));
  const held = useStore(holdStore, s => s[column]);
  return held ?? all;
}

/**
 * 画这一栏的组件用的行模型：订阅它算模型用到的几样（这一栏读到的层、展开、画的是「文档」还是「全部文件」、正在移到回收站的、打开着的那一篇的多维表格），
 * 哪一样变了就重画，答 columnModel(column)（没变时同一个对象）。挂着时这一栏算画着的（换「文档 / 全部文件」时先读好再换）
 */
export function useColumnModel(column: string): TreeModel {
  const all = useDrawnAll(column);
  useStore(foldersStore, s => (all ? s.entries[column] : s.levels[column]));
  useStore(treeStore, s => s.expanded);
  useStore(trashingStore, s => s);
  useStore(lateStore, s => s[column]);
  const prefix = `~${column}/`;
  useStore(sessionStore, s => (s.connected && s.slug?.startsWith(prefix) ? s.slug : null));
  useStore(sessionStore, s => (s.connected && s.slug?.startsWith(prefix) ? s.databases ?? null : null));
  useEffect(() => {
    drawing.set(column, (drawing.get(column) ?? 0) + 1);
    return () => { const left = (drawing.get(column) ?? 1) - 1; if (left > 0) drawing.set(column, left); else drawing.delete(column); };
  }, [column]);
  return columnModel(column);
}

/**
 * 读这一栏展开了还没读到的层（文件树 ④：要读哪几层是模型说的，不是哪几行正好画在页面上；视口渲染以后不画的行也照读）：
 * 根和每一行展开着的下面那一层（shownLevels）。「文档」的层没读过（undefined）就读（loadLevel）；「全部文件」的一样（loadEntries），
 * 灰着的文件夹（版本库、依赖、构建的）下面那一层没人盯着，每次重新出现（展开、换到「全部文件」、栏打开）都安静地重读一遍，读完再换上。
 * 和原来各层挂载时自己读的一样：画这一栏的组件挂着时才读（栏收着、找不到文件夹时不读）
 */
export function useColumnLevels(column: string, model: TreeModel, all: boolean) {
  const dimShown = useRef(new Set<string>());
  useEffect(() => watchLate(column, model, all), [column, model, all]);
  useEffect(() => () => endLate(column), [column]);
  useEffect(() => {
    const read = foldersStore.get();
    const levels = shownLevels(model.rows);
    if (!all) {
      for (const { dir } of levels) if (read.levels[column]?.[dir] === undefined) void loadLevel(column, dir);
      return;
    }
    const before = dimShown.current;
    const now = new Set<string>();
    for (const { dir, dim } of levels) {
      if (dim) { now.add(dir); if (!before.has(dir)) void loadEntries(column, dir, true); }
      else if (read.entries[column]?.[dir] === undefined) void loadEntries(column, dir);
    }
    dimShown.current = now;
  }, [column, model, all]);
}

/** 文件夹 dir 那一层在服务器上的顺序（folder/order 的整层：文档的文件 id、文件夹的名字，侧栏不画的也在）；「文档」那一层没读到时 null */
export const levelOrderOf = (column: string, dir: string) => levelOrder(foldersStore.get().levels[column]?.[dir]);

/**
 * 这一栏里打开着的那一行（画成 .selected 的：文档那一行，它的多维表格整页开着时不是；「全部文件」里没登记的文件打开着它的信息页时是它那一行），
 * 能选的：它的 key；没有时 null（Shift+点击刚开始选时从它起）
 */
export function openKey(column: string, model: TreeModel = columnModel(column)): string | null {
  const current = currentEntry(navStore.get());
  const prefix = `~${column}/`;
  if (!current?.startsWith(prefix)) return null;
  const rest = current.slice(prefix.length);
  if (model.pickIndex(`doc:${rest}`) >= 0) {
    const s = sessionStore.get();
    const full = s.slug === current && s.connected && s.full && s.databases?.some(one => one.key === s.full);
    return full ? null : `doc:${rest}`;
  }
  return model.pickIndex(`file:${rest}`) >= 0 ? `file:${rest}` : null;
}

/** 这一栏里 key 那一行画在页面上的元素（还没画出来时 null） */
export const rowElement = (column: string, key: string) => document.querySelector<HTMLElement>(`.section[data-folder="${CSS.escape(column)}"] .row[data-pick="${CSS.escape(key)}"]`);

/** 等到 check 答出东西（读到的层、展开、删除、工作区变了时再问），最多 ms 毫秒；stop 答 true 时不等了。先问一次 */
function until<T>(check: () => T | null, ms: number, stop: () => boolean): Promise<T | null> {
  const now = check();
  if (now !== null || ms <= 0) return Promise.resolve(now);
  return new Promise(resolve => {
    const offs: (() => void)[] = [];
    let timer = 0;
    const done = (value: T | null) => { for (const off of offs) off(); clearTimeout(timer); resolve(value); };
    const again = () => {
      if (stop()) { done(null); return; }
      const found = check();
      if (found !== null) done(found);
    };
    offs.push(foldersStore.subscribe(again), treeStore.subscribe(again), trashingStore.subscribe(again));
    timer = window.setTimeout(() => done(stop() ? null : check()), ms);
  });
}

/** 等一小会儿（React 把 store 的改动画到页面上）：用定时器，不用 requestAnimationFrame（窗口在后台时它停着，等的人就一直挂着） */
const aMoment = () => new Promise<void>(resolve => setTimeout(resolve, 16));

/**
 * 分页的层（0.5.2 文件树 ⑤）里 key 那一行可能还没读到：问服务器它在哪（GET folder/where：从第一层往下每一层它那一行在第几行），展开它上面的几层，
 * 每一层只读它那一行所在的那一页（state/folders.ts levelSlots，按它答的版本）；侧栏不列它（missing、unlisted）、读不到时答 false。
 * 问完以后哪一层又变了：再问一次它在哪，至多三次
 */
async function locate(column: string, key: string, stop: () => boolean): Promise<boolean> {
  const view = drawnAllOf(column) ? 'all' : 'documents';
  for (let tries = 0; tries < 3; tries++) {
    const where = await api.folderWhere(column, view, key).catch(() => null);
    if (!where || stop()) return false;
    revealFolderDoc(column, '');
    for (const level of where.levels.slice(1)) setExpandedKey(folderKey(column, level.dir), true);
    let read = true;
    for (const level of where.levels) {
      if (stop()) return false;
      read = read && (await levelSlots(view, column, level.dir, level.index, level.index + 1, level.version));
    }
    if (read) return true;
  }
  return false;
}

/**
 * 定位一行（docs/workbench.md「Local folder columns」）：column 那一栏里 key 那一行（没有 key 时：路径 path 的那一行）。
 * expand（要给 path）：先打开这一栏、展开它上面的几层（state/folders.ts revealFolderDoc）；wait：模型里还没有它时等多久（那几层读到），
 * 0 是只看现在的。模型里没有它、又给了 key 时（分页的层里还没读到那一页，0.5.2 文件树 ⑤）按 folder/where 问它在哪、读那几页（locate）。
 * 模型里有了以后：页面上画着它就滚到看得见（block: nearest），没画着（视口窗口外）请这一栏的窗口按模型里的位置滚过去（state/columnWindow.ts），
 * 等页面画出它（至多二十来次、每次 16 ms），答它的元素；等不到、stop 答 true 时 null
 */
export async function revealRow(column: string, find: { key?: string; path?: string }, { expand = false, wait = 0, stop = () => false }: { expand?: boolean; wait?: number; stop?: () => boolean } = {}): Promise<HTMLElement | null> {
  if (expand && find.path !== undefined) revealFolderDoc(column, parentOf(find.path));
  const keyIn = (model: TreeModel) => (find.key !== undefined && model.indexOf(find.key) >= 0 ? find.key : find.path !== undefined ? model.rowAtPath(find.path)?.key ?? null : null);
  let key = keyIn(columnModel(column));
  if (key === null && wait > 0 && find.key !== undefined) {
    // 先按读到的层等一小会儿（展开的那几层正在读），还没有就问服务器
    key = await until(() => keyIn(columnModel(column)), Math.min(wait, 300), stop);
    if (key === null && !stop() && (await locate(column, find.key, stop))) key = keyIn(columnModel(column));
  }
  if (key === null) key = await until(() => keyIn(columnModel(column)), wait, stop);
  if (key === null) return null;
  let row = rowElement(column, key);
  if (!row && !stop()) columnWindows.get(column)?.scrollTo(key);
  for (let tries = 0; !row && tries < 20 && !stop(); tries++) {
    await aMoment();
    row = rowElement(column, key);
  }
  if (!row || stop()) return null;
  row.scrollIntoView({ block: 'nearest' });
  return row;
}

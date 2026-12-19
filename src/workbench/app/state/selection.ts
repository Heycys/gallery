import { pushLayer } from '../lib/layers';
import { createStore } from '../lib/store';
import { workspaceStore } from '../workspace/store';
import { foldersStore, warmBin } from './folders';
import { allFilesOf, treeStore } from './tree';
import { addKeys, coveredBy, keyKind, pickedCounts, pruneKeys, rangeKeys, toggleKey, withoutCovered } from '../../../shared/selection.mjs';

/**
 * 侧栏的多选（docs/workbench.md「Choosing several」；批量文件计划 3.6，batch-select）：本地文件夹那一栏里选几行，交给批量的移动、删除（batch-ui）。
 * 规矩在 shared/selection.mjs（纯函数，单元测试 tests/unit/sidebar-selection.mjs）：
 * - 一行按 key 认，不按它在哪：文档 doc:<文件 id>（外面改了名还是它），文件夹 dir:<路径>，没登记的文件 file:<路径>；
 * - 一次只在一栏里选（column）：在别的栏开始选，原来的清掉；收藏、合集、单独打开的文件的行不能选（它们的行没有 data-pick）；
 * - 进多选是明确的一步（右键「选择多个」、Shift+点击、Shift+↑↓、Ctrl/⌘+A），退出是 Esc（浮层栈里的一层）或选择条的「完成」，选择一起清掉；
 * - 范围从不自己变大：Shift 连选只收屏幕上有的行（收着的文件夹里的不算），选中的文件夹盖住它里面的（那些行画成“随它一起”，不进选择），
 *   重新读到一层只会剪掉不在了的（剪掉了，选择条的计数闪一下）；切换「文档 / 全部文件」、这一栏被移除，都清空。
 * 每一行的事实（种类、路径、名字、灰着的原因）在选中的那一刻从它那一行读（data-pick、data-path、data-dim、data-link、data-format），
 * 侧栏的行怎么画在 features/sidebar/usePick.tsx
 */

export type PickKind = 'doc' | 'dir' | 'file';
/**
 * 选中的一行：种类、它在这一栏里的路径、名字（文件名）；dim：灰着的原因（vcs 版本库、别的是依赖或构建）；link：符号链接；format：文档的格式；
 * kids：一页的同名文件夹（子页面，S3）：选上这一页，里面的随它一起（和选上一个文件夹一样）
 */
export interface PickFact { kind: PickKind; path: string; name: string; dim?: string; link?: boolean; format?: string; kids?: string }

interface SelectionState {
  /** 在哪一栏里选（文件夹 id）；没在选时 null */
  column: string | null;
  mode: boolean;
  /** 开始选的时候那一栏是不是「全部文件」：换了就清空 */
  all: boolean;
  /** 选中的，按选进来的先后 */
  keys: string[];
  /** keys 的集合（每一行查自己在不在里面） */
  set: ReadonlySet<string>;
  /** 选中的文件夹的路径（每一行查自己是不是随它们一起） */
  dirs: string[];
  /** Shift 连选从哪一行起（上一次点的那一行） */
  anchor: string | null;
  facts: Record<string, PickFact>;
  /** 刷新时剪掉了几次（选择条的计数闪一下） */
  flash: number;
}

const EMPTY: SelectionState = { column: null, mode: false, all: false, keys: [], set: new Set(), dirs: [], anchor: null, facts: {}, flash: 0 };
export const selectionStore = createStore<SelectionState>(EMPTY);

/** 一个 key 连带着的文件夹：文件夹自己；选上的一页是它的同名文件夹（子页面随它一起，S3）；别的没有 */
const coverOf = (facts: Record<string, PickFact>) => (key: string) => (keyKind(key) === 'dir' ? key.slice(4) : facts[key]?.kids ?? null);
const dirsOf = (keys: string[], facts: Record<string, PickFact>) => keys.map(coverOf(facts)).filter((dir): dir is string => Boolean(dir));
/** 换上新的 keys（集合、文件夹跟着算，事实只留 keys 里的） */
function withKeys(state: SelectionState, keys: string[], facts: Record<string, PickFact> = state.facts, patch: Partial<SelectionState> = {}): SelectionState {
  const kept: Record<string, PickFact> = {};
  for (const key of keys) if (facts[key]) kept[key] = facts[key];
  return { ...state, ...patch, keys, set: new Set(keys), dirs: dirsOf(keys, kept), facts: kept };
}

/** 这一栏是不是在多选里 */
export const pickingIn = (column: string, state: SelectionState = selectionStore.get()) => state.mode && state.column === column;
/** 选了几项（选中的文件夹里面的不另算） */
export const pickedCount = (state: SelectionState = selectionStore.get()) => state.keys.length;
/** 路径 path 的那一行随哪个选中的文件夹一起（那一栏在多选里时），没有是 null */
export const coveredIn = (column: string, path: string, state: SelectionState = selectionStore.get()) => (pickingIn(column, state) && state.dirs.length ? coveredBy(path, state.dirs) : null);

// ---- 行上读的事实 ----

/** 一行所在的栏（文件夹 id） */
const columnOf = (row: Element) => row.closest<HTMLElement>('.section[data-folder]')?.dataset.folder ?? null;
/** 那一栏里屏幕上有的、能选的行，从上到下 */
export const rowsOf = (column: string) => [...document.querySelectorAll<HTMLElement>(`.section[data-folder="${CSS.escape(column)}"] .row[data-pick]`)];
/** 灰着的一行灰的原因：它自己（灰着的文件夹那一行的 data-dim），或者装着它的、灰着的那个文件夹的 */
function dimOf(row: HTMLElement): string | undefined {
  if (!row.classList.contains('entry-dim')) return undefined;
  if (row.dataset.dim) return row.dataset.dim;
  for (let node = row.closest('.node')?.parentElement?.closest('.node'); node; node = node.parentElement?.closest('.node')) {
    const dim = node.querySelector<HTMLElement>(':scope > .row')?.dataset.dim;
    if (dim) return dim;
  }
  return 'dim';
}
/** 一行的 key 和它的事实 */
function factOf(row: HTMLElement): [string, PickFact] | null {
  const key = row.dataset.pick;
  const kind = key ? keyKind(key) as PickKind | null : null;
  const path = row.dataset.path;
  if (!key || !kind || path === undefined) return null;
  const dim = dimOf(row);
  return [key, { kind, path, name: path.slice(path.lastIndexOf('/') + 1), ...(dim ? { dim } : {}), ...(row.dataset.link !== undefined ? { link: true } : {}), ...(row.dataset.format ? { format: row.dataset.format } : {}), ...(row.dataset.kids ? { kids: row.dataset.kids } : {}) }];
}
const factsOf = (rows: HTMLElement[]) => Object.fromEntries(rows.map(factOf).filter((each): each is [string, PickFact] => each !== null));
/** 这一栏里打开着的那一行（Shift 连选在没有起点时从它起） */
const openRowOf = (column: string) => rowsOf(column).find(row => row.classList.contains('selected')) ?? null;

// ---- 进出 ----

let popLayer: (() => void) | null = null;
let unwatch: (() => void) | null = null;

/** 开始在 column 这一栏里选（在别的栏里选着的清掉）；已经在这一栏里选着时什么也不改 */
function begin(column: string) {
  const state = selectionStore.get();
  if (pickingIn(column, state)) return;
  if (state.mode) stopPicking();
  selectionStore.set({ ...EMPTY, column, mode: true, all: allFilesOf(treeStore.get(), column) });
  popLayer = pushLayer(() => stopPicking());
  unwatch = watch(column);
  warmBin(column); // 选了多个多半要删：系统回收站的 PowerShell 先起来（tree-place）
}

/** 退出多选，选择清空（Esc、选择条的「完成」，切换「文档 / 全部文件」、这一栏被移除时） */
export function stopPicking() {
  popLayer?.();
  popLayer = null;
  unwatch?.();
  unwatch = null;
  const state = selectionStore.get();
  if (state.mode || state.keys.length) selectionStore.set(EMPTY);
}

/**
 * 收起来以前的多选照原样放回（批量移到回收站整批没删成时：workspace/batch.ts trashRun 在途时先收起，tree-place 检查）。
 * 已经又在选（读者这期间自己开始选了）时什么也不改；那几行这时不在侧栏里的，下一次剪选择时剪掉
 */
export function resumePicking(saved: SelectionState) {
  if (!saved.mode || !saved.column || selectionStore.get().mode) return;
  begin(saved.column);
  selectionStore.set(state => withKeys(state, saved.keys, saved.facts, { anchor: saved.anchor }));
}

/** 右键「选择多个」：在这一行的栏里开始选，选上这一行 */
export function startPicking(row: HTMLElement) {
  const column = columnOf(row);
  if (!column) return;
  begin(column);
  pickRow(row);
}

/** 「选择」：把这一行加进选择（不在多选里时先进去）；随选中的文件夹一起的不加 */
export function pickRow(row: HTMLElement) {
  const column = columnOf(row);
  const fact = factOf(row);
  if (!column || !fact) return;
  begin(column);
  selectionStore.set(state => {
    if (state.set.has(fact[0])) return { ...state, anchor: fact[0] };
    const facts = { ...state.facts, [fact[0]]: fact[1] };
    return withKeys(state, addKeys(state.keys, [fact[0]], (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor: fact[0] });
  });
}

/** 单击、Ctrl/⌘+点击、空格（在多选里）：选上或取消这一行；起点换成它 */
export function togglePick(row: HTMLElement) {
  const column = columnOf(row);
  const fact = factOf(row);
  if (!column || !fact) return;
  begin(column);
  selectionStore.set(state => {
    const facts = { ...state.facts, [fact[0]]: fact[1] };
    return withKeys(state, toggleKey(state.keys, fact[0], (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor: fact[0] });
  });
}

/**
 * Shift+点击：从起点到这一行，屏幕上有的行都选上（原来选着的不动）；起点是上一次点的那一行，刚开始选时是这一栏里打开着的那一行，
 * 都没有（或它不在屏幕上了）就只这一行。之后起点换成这一行
 */
export function pickRange(row: HTMLElement) {
  const column = columnOf(row);
  const fact = factOf(row);
  if (!column || !fact) return;
  const fresh = !pickingIn(column);
  const open = fresh ? openRowOf(column) : null;
  begin(column);
  const rows = rowsOf(column);
  const order = rows.map(each => each.dataset.pick!);
  const anchor = fresh ? open?.dataset.pick ?? null : selectionStore.get().anchor;
  const range = rangeKeys(order, anchor, fact[0]);
  const inRange = new Set(range);
  addRange(rows.filter(each => inRange.has(each.dataset.pick!)), fact[0]);
}

/** Ctrl/⌘+A、「全选」：这一栏里屏幕上有的行都选上（收着的文件夹里的不算；选中的文件夹盖住的不另算） */
export function pickAll(row: HTMLElement) {
  const column = columnOf(row);
  if (!column) return;
  begin(column);
  addRange(rowsOf(column), selectionStore.get().anchor);
}

function addRange(rows: HTMLElement[], anchor: string | null) {
  const added = factsOf(rows);
  selectionStore.set(state => {
    const facts = { ...state.facts, ...added };
    return withKeys(state, addKeys(state.keys, rows.map(each => each.dataset.pick!).filter(key => added[key]), (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor });
  });
}

/**
 * ↑ ↓（焦点在这一栏的一行上、在多选里）：焦点挪到上一行、下一行；extend（按着 Shift，不在多选里时先进去）：挪开的这一行和挪到的那一行都选上。
 * 答挪了没有
 */
export function moveFocus(row: HTMLElement, by: 1 | -1, extend: boolean): boolean {
  const column = columnOf(row);
  if (!column) return false;
  const rows = rowsOf(column);
  const next = rows[rows.indexOf(row) + by];
  if (!next) return false;
  next.focus();
  next.scrollIntoView({ block: 'nearest' });
  if (extend) {
    begin(column);
    addRange([row, next], next.dataset.pick ?? null);
  }
  return true;
}

// ---- 给批量操作的 ----

/** 选中的几项，交给批量的路由（batch-ui）：文档 { doc: 文件 id }、文件夹 { dir: 路径 }、没登记的文件 { file: 路径 }；选中的文件夹里面的不在其中 */
export type PickedItem = { doc: string } | { dir: string } | { file: string };
export function pickedItems(state: SelectionState = selectionStore.get()): PickedItem[] {
  return state.keys.flatMap((key): PickedItem[] => {
    const kind = keyKind(key);
    const value = key.slice(key.indexOf(':') + 1);
    return kind === 'doc' ? [{ doc: value }] : kind === 'dir' ? [{ dir: value }] : kind === 'file' ? [{ file: value }] : [];
  });
}

/** 选中的几种各几项，和不能移动、删除的那几项（灰着的文件夹和里面的、符号链接、旧版文档：shared/selection.mjs blockedOf） */
export const pickedKinds = (state: SelectionState = selectionStore.get()) => pickedCounts(state.keys, (key: string) => state.facts[key]);

/**
 * Delete、Backspace（Mac 上 ⌘⌫），焦点在这一栏里一行选中的行上（usePick.tsx）：把选中的移到回收站。这里只是一个口子：确认卡和执行是 batch-ui 的
 * （它用 setTrashPicked 接上），没接上时什么也不做
 */
let trashHandler: (() => void) | null = null;
export const setTrashPicked = (handler: (() => void) | null) => { trashHandler = handler; };
export function trashPicked() { trashHandler?.(); }

// ---- 跟着侧栏读到的变 ----

/**
 * 在多选里时盯着：那一栏读到的层（重新读了一层：不在了的剪掉；文档按文件 id 跟，换了位置的换上新路径，进了选中的文件夹的放掉），
 * 「文档 / 全部文件」（换了就清空），这一栏还在不在（被移除就清空）
 */
function watch(column: string): () => void {
  const prune = () => {
    const state = selectionStore.get();
    if (!pickingIn(column, state) || !state.keys.length) return;
    const { found, unsure, kids } = presentIn(column, state.all);
    const facts: Record<string, PickFact> = { ...state.facts };
    for (const key of state.keys) {
      const path = found.get(key);
      if (path !== undefined && facts[key] && facts[key].path !== path) facts[key] = { ...facts[key], path, name: path.slice(path.lastIndexOf('/') + 1) };
      // 一页的同名文件夹跟着读到的走（改了名、配上了、散了）
      if (found.has(key) && facts[key] && keyKind(key) === 'doc' && !state.all && facts[key].kids !== kids.get(key)) {
        const { kids: _, ...rest } = facts[key];
        facts[key] = kids.has(key) ? { ...rest, kids: kids.get(key)! } : rest;
      }
    }
    const parentOf = (key: string) => { const path = facts[key]?.path ?? ''; return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''; };
    const kept = withoutCovered(pruneKeys(state.keys, (key: string) => found.has(key), (key: string) => unsure.has(parentOf(key))), (key: string) => facts[key]?.path, coverOf(facts));
    const moved = state.keys.some(key => facts[key] !== state.facts[key]);
    if (kept.length === state.keys.length && !moved) return;
    selectionStore.set(withKeys(state, kept, facts, { flash: state.flash + (kept.length < state.keys.length ? 1 : 0), anchor: state.anchor && kept.includes(state.anchor) ? state.anchor : null }));
  };
  const offLevels = foldersStore.subscribe(prune);
  const offTree = treeStore.subscribe(() => { if (allFilesOf(treeStore.get(), column) !== selectionStore.get().all) stopPicking(); });
  const offColumn = workspaceStore.subscribe(() => {
    const ws = workspaceStore.get();
    if (ws.status === 'ready' && (!ws.folders[column] || !ws.meta.groups.some(group => group.folder === column))) stopPicking();
  });
  return () => { offLevels(); offTree(); offColumn(); };
}

/**
 * 那一栏读到的层里有的条目（key → 路径），和说不准的层（正在读、读不出来、没列全的：那里面的不剪）。
 * 「文档」读的是 folder/tree 的层，「全部文件」读的是 folder/entries 的层（state/folders.ts）
 */
function presentIn(column: string, all: boolean): { found: Map<string, string>; unsure: Set<string>; kids: Map<string, string> } {
  const found = new Map<string, string>();
  const unsure = new Set<string>();
  const kids = new Map<string, string>();
  const read = foldersStore.get();
  if (all) {
    for (const [dir, level] of Object.entries(read.entries[column] ?? {})) {
      if (level === 'loading' || 'error' in level) { unsure.add(dir); continue; }
      if (level.cut) unsure.add(dir);
      for (const folder of level.folders) found.set(`dir:${folder.path}`, folder.path);
      for (const file of level.files) found.set(file.doc ? `doc:${file.doc.id}` : `file:${file.path}`, file.path);
    }
  } else {
    for (const [dir, level] of Object.entries(read.levels[column] ?? {})) {
      if (level === 'loading' || 'error' in level) { unsure.add(dir); continue; }
      if (level.pending) unsure.add(dir);
      // 和一页配上的同名文件夹（S3）没有自己那一行、选不上：不算在（换成配着以前选上的，剪掉）；那一页记下它
      for (const folder of level.folders) if (!folder.paired) found.set(`dir:${folder.path}`, folder.path);
      for (const doc of level.documents) {
        found.set(`doc:${doc.id}`, doc.path);
        if (doc.kids) kids.set(`doc:${doc.id}`, doc.kids.dir);
      }
    }
  }
  return { found, unsure, kids };
}

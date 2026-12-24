import { pushLayer } from '../lib/layers';
import { createStore } from '../lib/store';
import { workspaceStore } from '../workspace/store';
import { foldersStore, levelKeys, levelSlots, trashingAt, trashingStore, warmBin } from './folders';
import { allFilesOf, treeStore } from './tree';
import { addKeys, coveredBy, keyKind, pickedCounts, pruneKeys, toggleKey, withoutCovered } from '../../../shared/selection.mjs';
import { docKey, nameOf, pickFact, type TreeRow } from '../../../shared/tree-rows.mjs';
import { t } from '../../../shared/i18n/index.mjs';
import { toast } from '../components/Toast';
import { columnModel, drawnAllOf, openKey, rowElement } from './treeModel';
import { columnWindows } from './columnWindow';

/**
 * 侧栏的多选（docs/workbench.md「Choosing several」；批量文件计划 3.6，batch-select）：本地文件夹那一栏里选几行，交给批量的移动、删除（batch-ui）。
 * 规矩在 shared/selection.mjs（纯函数，单元测试 tests/unit/sidebar-selection.mjs）：
 * - 一行按 key 认，不按它在哪：文档 doc:<文件 id>（外面改了名还是它），文件夹 dir:<路径>，没登记的文件、还没有文件 id 的文档 file:<路径>；
 * - 一次只在一栏里选（column）：在别的栏开始选，原来的清掉；收藏、合集、单独打开的文件的行不能选（它们的行没有 data-pick）；
 * - 进多选是明确的一步（右键「选择多个」、Shift+点击、Shift+↑↓、Ctrl/⌘+A），退出是 Esc（浮层栈里的一层）或选择条的「完成」，选择一起清掉；
 * - 范围从不自己变大：Shift 连选只收这一栏看得见的行（收着的文件夹里的不算），选中的文件夹盖住它里面的（那些行画成“随它一起”，不进选择），
 *   重新读到一层只会剪掉不在了的（剪掉了，选择条的计数闪一下）；切换「文档 / 全部文件」、这一栏被移除，都清空。
 * 哪些行、什么顺序、每一行的事实（种类、路径、名字、灰着的原因、链接、格式、一页的同名文件夹）在选中的那一刻从这一栏的行模型读
 * （state/treeModel.ts，src/shared/tree-rows.mjs：按读到的层和展开状态算的，和页面上画出来的 .row[data-pick] 同一个顺序），不读页面上的行；
 * 这里的函数按（栏，key）认一行。侧栏的行怎么画在 features/sidebar/usePick.tsx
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

// ---- 行的事实：从这一栏的行模型读（state/treeModel.ts，文件树 ④），不读页面上的行 ----

/** 那一栏里看得见的、能选的行的 key，从上到下（收着的文件夹里的不在；页面上的 .row[data-pick] 是同样的顺序） */
export const keysOf = (column: string) => columnModel(column).picks();
/**
 * 一行的 key 和它的事实（种类、路径、名字；灰着的原因：它自己的，或者装着它的、灰着的那个文件夹的；链接；文档的格式；一页的同名文件夹）：
 * 那一栏的模型里没有这一行（收着、没读到、不能选）时 null
 */
function factOf(column: string, key: string): [string, PickFact] | null {
  const fact = pickFact(columnModel(column).row(key));
  return fact ? [key, fact as PickFact] : null;
}
const factsOf = (column: string, keys: string[]) => Object.fromEntries(keys.map(key => factOf(column, key)).filter((each): each is [string, PickFact] => each !== null));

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

/** 右键「选择多个」：在 column 这一栏里开始选，选上 key 那一行 */
export function startPicking(column: string, key: string) {
  if (!factOf(column, key)) return;
  begin(column);
  pickRow(column, key);
}

/** 「选择」：把 column 这一栏里 key 那一行加进选择（不在多选里时先进去）；随选中的文件夹一起的不加 */
export function pickRow(column: string, key: string) {
  const fact = factOf(column, key);
  if (!fact) return;
  begin(column);
  selectionStore.set(state => {
    if (state.set.has(fact[0])) return { ...state, anchor: fact[0] };
    const facts = { ...state.facts, [fact[0]]: fact[1] };
    return withKeys(state, addKeys(state.keys, [fact[0]], (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor: fact[0] });
  });
}

/** 单击、Ctrl/⌘+点击、空格（在多选里）：选上或取消这一行；起点换成它 */
export function togglePick(column: string, key: string) {
  const fact = factOf(column, key);
  if (!fact) return;
  begin(column);
  selectionStore.set(state => {
    const facts = { ...state.facts, [fact[0]]: fact[1] };
    return withKeys(state, toggleKey(state.keys, fact[0], (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor: fact[0] });
  });
}

/**
 * Shift+点击：从起点到这一行，这一栏看得见的行都选上（原来选着的不动；收着的文件夹里的不算，行模型里没有它们）；起点是上一次点的那一行，
 * 刚开始选时是这一栏里打开着的那一行（treeModel.ts openKey），都没有（或它收起来了）就只这一行。之后起点换成这一行。
 * 中间有分页的层还没读到的行（模型的 hole，0.5.2 文件树 ⑤）：按那一层读到的版本问服务器那几行的 key（addAcross），这一层这时已经变了就一行也不加，
 * 说「列表刚刚变了，请重新选择」（计划 §5.9：不悄悄合并、不自动拆）
 */
export function pickRange(column: string, key: string) {
  const model = columnModel(column);
  if (!factOf(column, key)) return;
  const fresh = !pickingIn(column);
  const open = fresh ? openKey(column, model) : null;
  begin(column);
  const anchor = fresh ? open : selectionStore.get().anchor;
  const holes = model.holesBetween(anchor, key);
  if (holes.length && anchor !== null) { void addAcross(column, anchor, key, key); return; }
  addRange(column, model.range(anchor, key), key);
}

/** Ctrl/⌘+A、「全选」：这一栏里看得见的行都选上（收着的文件夹里的不算；选中的文件夹盖住的不另算） */
export function pickAll(column: string) {
  begin(column);
  const model = columnModel(column);
  if (model.holes().length && model.size) { void addAcross(column, model.rowAt(0).key, model.rowAt(model.size - 1).key, selectionStore.get().anchor); return; }
  addRange(column, keysOf(column), selectionStore.get().anchor);
}

/** 服务器答的一行（fields=keys）的事实：和模型里那一行的一样（pickFact），灰着的原因照它自己的，没有就照它所在的 hole（灰着的层里的） */
function factFrom(row: { key: string; kind: string; path: string; format?: unknown; kids?: unknown; dim?: unknown; link?: unknown }, hole: TreeRow): PickFact | null {
  const kind = row.kind === 'doc' ? 'doc' as const : keyKind(row.key); // 还没有文件 id 的文档 key 是 file:<路径>（0.5.4）
  if (!kind) return null;
  const dim = typeof row.dim === 'string' ? row.dim : hole.dim;
  return {
    kind, path: row.path, name: nameOf(row.path),
    ...(dim ? { dim } : {}), ...(row.link ? { link: true } : {}), ...(kind === 'doc' && typeof row.format === 'string' ? { format: row.format } : {}), ...(typeof row.kids === 'string' ? { kids: row.kids } : {}),
  };
}

/**
 * 从 from 到 to（模型里的两行，都算）选上，中间分页的层没读到的行按那一层读到的版本问服务器（state/folders.ts levelKeys：只要 key 和选择用的几样），
 * 读到的行照模型：都问到了才一起加进选择，顺序和侧栏从上到下一样；有一段这时已经变了（stale）、问不到：一行也不加，说「列表刚刚变了，请重新选择」。
 * 问的时候退出了多选、换了一栏：不加
 */
async function addAcross(column: string, from: string, to: string, anchor: string | null) {
  const model = columnModel(column);
  const a = model.indexOf(from);
  const b = model.indexOf(to);
  if (a < 0 || b < 0) return;
  const rows = model.rows.slice(Math.min(a, b), Math.max(a, b) + 1);
  const view = selectionStore.get().all ? 'all' : 'documents';
  const holes = rows.filter(row => row.kind === 'hole');
  const asked = await Promise.all(holes.map(hole => levelKeys(view, column, hole.parent, hole.start ?? 0, hole.span ?? 0)));
  if (!pickingIn(column)) return;
  if (asked.some(each => each === null)) { toast(t('列表刚刚变了，请重新选择'), { tone: 'error' }); return; }
  const keys: string[] = [];
  const added: Record<string, PickFact> = {};
  const trashing = trashingStore.get();
  for (const row of rows) {
    if (row.kind === 'hole') {
      for (const each of asked[holes.indexOf(row)] ?? []) {
        const fact = factFrom(each, row);
        if (!fact || trashingAt(trashing, column, each.path)) continue;
        keys.push(each.key);
        added[each.key] = fact;
      }
      continue;
    }
    const fact = pickFact(row);
    if (!fact) continue;
    keys.push(row.key);
    added[row.key] = fact as PickFact;
  }
  selectionStore.set(state => {
    if (!pickingIn(column, state)) return state;
    const facts = { ...state.facts, ...added };
    return withKeys(state, addKeys(state.keys, keys, (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor });
  });
}

function addRange(column: string, keys: string[], anchor: string | null) {
  const added = factsOf(column, keys);
  selectionStore.set(state => {
    const facts = { ...state.facts, ...added };
    return withKeys(state, addKeys(state.keys, keys.filter(key => added[key]), (key: string) => facts[key]?.path, coverOf(facts)), facts, { anchor });
  });
}

/**
 * ↑ ↓（焦点在这一栏 key 那一行上、在多选里）：焦点挪到上一行、下一行（模型里能选的下一个 key，再把焦点交给它那一行）；
 * extend（按着 Shift，不在多选里时先进去）：挪开的这一行和挪到的那一行都选上。答挪了没有
 */
export function moveFocus(column: string, key: string, by: 1 | -1, extend: boolean): boolean {
  const step = columnModel(column).step(key, by);
  if (!step) return false;
  // 下一行在分页的层里还没读到（0.5.2 文件树 ⑤）：读它那一页，读到了再挪
  if ('hole' in step) {
    const { hole } = step;
    const at = by === 1 ? hole.start ?? 0 : (hole.start ?? 0) + (hole.span ?? 1) - 1;
    const view = drawnAllOf(column) ? 'all' : 'documents';
    void levelSlots(view, column, hole.parent, at, at + 1).then(read => {
      const again = read ? columnModel(column).step(key, by) : null;
      if (again && !('hole' in again)) moveFocus(column, key, by, extend);
    });
    return true;
  }
  const next = step.key;
  const row = rowElement(column, next);
  const land = (el: HTMLElement) => {
    el.focus();
    el.scrollIntoView({ block: 'nearest' });
    if (extend) {
      begin(column);
      addRange(column, [key, next], next);
    }
  };
  if (row) { land(row); return true; }
  // 下一行还没画出来（视口窗口外：焦点那一行滚远了还画着）：按模型里的位置滚过去，画出来了再挪
  if (!columnWindows.get(column)?.scrollTo(next)) return false;
  void (async () => {
    for (let tries = 0; tries < 20; tries++) {
      await new Promise(resolve => setTimeout(resolve, 16));
      const el = rowElement(column, next);
      if (el) { land(el); return; }
    }
  })();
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
 * 在多选里时盯着：那一栏读到的层（重新读了一层：不在了的剪掉；文档按文件 id 跟，换了位置的换上新路径，进了选中的文件夹的放掉；按路径选上的
 * 文件登记了、有了文件 id 的，换成它的 doc:<文件 id>，还是选着：0.5.4），
 * 「文档 / 全部文件」（换了就清空），这一栏还在不在（被移除就清空）
 */
function watch(column: string): () => void {
  const prune = () => {
    const state = selectionStore.get();
    if (!pickingIn(column, state) || !state.keys.length) return;
    const { found, unsure, kids, named } = presentIn(column, state.all);
    const facts: Record<string, PickFact> = { ...state.facts };
    const keyNow = (key: string) => (keyKind(key) === 'file' && !found.has(key) ? named.get(key.slice('file:'.length)) ?? key : key);
    const keys = state.keys.map(keyNow);
    keys.forEach((key, at) => { const was = state.keys[at]; if (key !== was && facts[was]) facts[key] = { ...facts[was], kind: 'doc' }; });
    for (const key of keys) {
      const path = found.get(key);
      if (path !== undefined && facts[key] && facts[key].path !== path) facts[key] = { ...facts[key], path, name: path.slice(path.lastIndexOf('/') + 1) };
      // 一页的同名文件夹跟着读到的走（改了名、配上了、散了）
      if (found.has(key) && facts[key] && keyKind(key) === 'doc' && !state.all && facts[key].kids !== kids.get(key)) {
        const { kids: _, ...rest } = facts[key];
        facts[key] = kids.has(key) ? { ...rest, kids: kids.get(key)! } : rest;
      }
    }
    const parentOf = (key: string) => { const path = facts[key]?.path ?? ''; return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''; };
    const kept = withoutCovered(pruneKeys(keys, (key: string) => found.has(key), (key: string) => unsure.has(parentOf(key))), (key: string) => facts[key]?.path, coverOf(facts));
    const moved = keys.some(key => facts[key] !== state.facts[key]);
    const anchor = state.anchor && keyNow(state.anchor);
    if (kept.length === state.keys.length && !moved) return;
    selectionStore.set(withKeys(state, kept, facts, { flash: state.flash + (kept.length < state.keys.length ? 1 : 0), anchor: anchor && kept.includes(anchor) ? anchor : null }));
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
 * 那一栏读到的层里有的条目（key → 路径），登记过的文件的路径 → key（named），和说不准的层（正在读、读不出来、没列全的：那里面的不剪）。
 * 「文档」「全部文件」读的都是 folder/level 的层（state/folders.ts）；分页读着、还有没读到的行的层也是说不准的
 */
function presentIn(column: string, all: boolean): { found: Map<string, string>; unsure: Set<string>; kids: Map<string, string>; named: Map<string, string> } {
  const found = new Map<string, string>();
  const unsure = new Set<string>();
  const kids = new Map<string, string>();
  const named = new Map<string, string>();
  const read = foldersStore.get();
  if (all) {
    for (const [dir, level] of Object.entries(read.entries[column] ?? {})) {
      if (level === 'loading' || 'error' in level) { unsure.add(dir); continue; }
      // 没列全的层（cut），分页读着、还有没读到的行的层（0.5.2 文件树 ⑤）：那里面不在读到的里面的不剪
      if (level.cut || (level.pages && level.pages.loaded < level.pages.total)) unsure.add(dir);
      for (const folder of level.folders) found.set(`dir:${folder.path}`, folder.path);
      for (const file of level.files) {
        const key = file.doc ? docKey(file.doc) : `file:${file.path}`;
        found.set(key, file.path);
        if (file.doc?.id !== undefined) named.set(file.path, key);
      }
    }
  } else {
    for (const [dir, level] of Object.entries(read.levels[column] ?? {})) {
      if (level === 'loading' || 'error' in level) { unsure.add(dir); continue; }
      if (level.pending || (level.pages && level.pages.loaded < level.pages.total)) unsure.add(dir);
      // 和一页配上的同名文件夹（S3）没有自己那一行、选不上：不算在（换成配着以前选上的，剪掉）；那一页记下它
      for (const folder of level.folders) if (!folder.paired) found.set(`dir:${folder.path}`, folder.path);
      for (const doc of level.documents) {
        const key = docKey(doc);
        found.set(key, doc.path);
        if (doc.id !== undefined) named.set(doc.path, key);
        if (doc.kids) kids.set(key, doc.kids.dir);
      }
    }
  }
  return { found, unsure, kids, named };
}

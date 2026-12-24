import { makeAhead } from '../workspace/api';
import { workspaceStore } from '../workspace/store';
import { sessionStore } from '../session/sessionStore';
import { splitStore, type PaneId } from './split';
import { keyEntry, keyFace } from './tabs';

/**
 * 打开文档提前开始（docs/workbench.md「Loaded ahead」）。读者点一份文档之前，手已经说了要去哪里：
 * - 光标在一行上停 REST 毫秒（键盘在侧栏里走到一行、快速打开里选中的那一项也一样）：请服务先把那一页做好、留着（POST folder/ahead）。
 *   不建 iframe，也不算打开了它：最近、历史、gallery status 都不变，文件一个字节不动。一个窗口同时只请一份，划过一长列时只请停下的那一行；
 *   读者正在打字、正在保存时不请（服务做页面的那一会儿顾不上别的）。
 * - 在一行上按下（左键，没有别的键）：这一栏马上在后台载入那一页（ReportView 的 press），不等松开；松开成了一次点击就用它，
 *   拖走、移开、右键、取消时丢掉，什么都没发生（页面在用上之前不开始编辑，src/editor/page/ahead.mjs）。
 * 一处听全部：侧栏的行（文件夹、收藏、合集里的，子页面也是行）、标签栏、快速打开的结果，都按它们自己的 data- 属性认。
 */

/** 停多久算停下（毫秒）：比划过一行长，比读者停下来再点短 */
export const REST = 80;
/** 按下以后移开这么多像素就不是点击了（和侧栏拖动开始的距离同一量级） */
export const SLIP = 4;
/** 松开以后这么久还没人用它：不是点击（按在别处、行自己没有打开什么） */
const UNUSED = 400;
/** 刚请过的这么久以内不再请同一份（毫秒）：服务留着它；这期间文件变了，打开时照常重新做 */
const AGAIN = 20_000;

/** 提前载入的只有这两种：它们的页面由服务做，别的（表格、网页、文本）不在这里等 */
const FORMATS = new Set(['markdown', 'gallery-html']);
const ROWS = '.row.folder-doc[data-id]:not(.preview-grant), .row.fav-file[data-id], .row.coll-item[data-entry], .doc-tab[data-key], .search-item[data-entry]';
/** 行里自己有事做的地方：按在它们上面不是打开这一行 */
const OWN = 'button, input, textarea, a, [contenteditable]';

/** target 在哪一份文档的行上（它的条目）；不在行上、行不能打开、不是上面两种格式的：null */
export function entryAt(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const row = target.closest<HTMLElement>(ROWS);
  if (!row || row.matches('.renaming, .picking, .editing, .fav-missing, .coll-missing, .missing')) return null;
  const own = target.closest(OWN);
  if (own && row.contains(own) && own !== row) return null;
  const key = row.dataset.entry ?? row.dataset.key ?? row.dataset.id ?? '';
  if (!key || keyFace(key)) return null; // 源码、原文视图的标签：载入的是另一种页面
  return FORMATS.has(workspaceStore.get().reports[keyEntry(key)]?.format ?? '') ? key : null;
}

/** 一栏的报告区（ReportView createFrames）：按下时载入、不用了丢掉、这一份在不在（显示着、留着、正在载入：不用再请服务做） */
export interface Presser { press(entry: string): void; release(): void; has(entry: string): boolean }
const pressers = new Map<PaneId, Presser>();
export function holdPresser(pane: PaneId, presser: Presser): () => void {
  pressers.set(pane, presser);
  return () => { if (pressers.get(pane) === presser) pressers.delete(pane); };
}
const here = () => pressers.get(splitStore.get().focus) ?? null;

/** 读者正在写或正在存（或者没连上、有卡片）：不请服务做别的 */
const writing = () => {
  const { pending, saving, offline } = sessionStore.get().flags;
  return pending || saving || offline;
};

// ---------- 停下 ----------
/** due：停够了 REST（还没停够的，别的做完时也不轮到它：慢慢划过一长列不会一份接一份地做） */
let resting: { entry: string; timer: number; due: boolean } | null = null;
let making = false;
const made = new Map<string, number>();

function restOn(entry: string | null) {
  if (resting?.entry === entry) return;
  if (resting) clearTimeout(resting.timer);
  resting = entry === null ? null : { entry, due: false, timer: window.setTimeout(() => {
    if (resting?.entry === entry) resting.due = true;
    void make(entry);
  }, REST) };
}
async function make(entry: string) {
  // 一个还在做：等它做完，看读者是不是还停在这一行
  if (making || writing() || here()?.has(entry) || Date.now() - (made.get(entry) ?? -Infinity) < AGAIN) return;
  making = true;
  made.delete(entry);
  made.set(entry, Date.now());
  if (made.size > 200) made.delete(made.keys().next().value!);
  const answer = await makeAhead(entry).catch(() => null);
  making = false;
  if (!answer?.made && answer?.reason === 'busy') made.delete(entry);
  if (resting?.due && resting.entry !== entry) void make(resting.entry);
}

// ---------- 按下 ----------
let pressed: { x: number; y: number; id: number } | null = null;
let unused = 0;
function letGo() {
  clearTimeout(unused);
  if (!pressed) return;
  pressed = null;
  here()?.release();
}

let watching = false;
/** 工作台挂上时听一次 */
export function watchAhead() {
  if (watching) return;
  watching = true;
  const on = { capture: true, passive: true } as const;
  document.addEventListener('pointerover', event => { if (event.pointerType === 'mouse') restOn(event.buttons ? null : entryAt(event.target)); }, on);
  document.addEventListener('focusin', event => restOn(entryAt(event.target)), on);
  document.addEventListener('pointerdown', event => {
    letGo();
    restOn(null);
    // 分屏时不：另一栏的页面也活着，照旧点了再载入
    if (event.button !== 0 || !event.isPrimary || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || splitStore.get().other) return;
    const entry = entryAt(event.target);
    if (!entry) return;
    pressed = { x: event.clientX, y: event.clientY, id: event.pointerId };
    here()?.press(entry);
  }, on);
  document.addEventListener('pointermove', event => {
    if (pressed && event.pointerId === pressed.id && event.buttons && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > SLIP) letGo();
  }, on);
  // 点击在松开以后紧接着来，用上它的是报告区（apply）：这里只等着，没人用才丢
  document.addEventListener('pointerup', () => { if (pressed) { clearTimeout(unused); unused = window.setTimeout(letGo, UNUSED); } }, on);
  for (const type of ['pointercancel', 'dragstart', 'contextmenu'] as const) document.addEventListener(type, letGo, on);
  window.addEventListener('blur', () => { restOn(null); letGo(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') letGo(); }, on);
}

/** 快速打开里键盘选中的那一项（它不拿焦点）：和光标停在上面一样 */
export const restOnEntry = (entry: string | null) => restOn(entry && FORMATS.has(workspaceStore.get().reports[entry]?.format ?? '') ? entry : null);

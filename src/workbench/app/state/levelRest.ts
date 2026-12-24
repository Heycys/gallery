import { popoverStore } from '../components/Popover';
import { renamingNow } from '../features/sidebar/RenameInput';
import { workspaceStore } from '../workspace/store';
import * as api from '../workspace/api';
import { dragSourceStore } from './columnWindow';
import { folderKey, foldersStore } from './folders';
import { pickingIn } from './selection';
import { treeStore } from './tree';

/**
 * 一层有没有人在用（0.5.4，docs/folders.md「A level from its names」，docs/workbench.md「Local folder columns」）：大文件夹还在读的时候，不知道里面有没有文档的文件夹
 * 先当普通行列着；整层都知道了以后，空的那些由服务器一次撤掉，但要等每个窗口都说没人在用这一层（那一层的 unsettled）。这里就是这个窗口说的话：
 * 侧栏 REST_AFTER 毫秒里没有滚动、没有动过指针和键盘，没有按着、拖着，没有开着的菜单，没有在改名，那一栏没有在多选，键盘的焦点不在这一层（和它下面）的行上，
 * 就是没人在用。展开着的文件夹（open）空的也留着，收起来才撤。话变了就说，没变隔 AGAIN 再说一次（服务器记 90 秒：窗口关了、睡着了，不会一直占着）。
 * 没有 unsettled 的层时什么都不听、不算
 */
const REST_AFTER = 600;
const EVERY = 300;
const AGAIN = 20_000;
/** 每次最多报几个展开着的文件夹（服务器也只收这么多） */
const OPEN_MOST = 5000;
/** 这个窗口的名字：只用来把几个窗口的话分开 */
const WINDOW = Math.random().toString(36).slice(2, 12);

let timer = 0;
let touched = 0;
let pressed = false;
const said = new Map<string, { words: string; at: number }>();

const inSidebar = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('#sidebar'));
const touch = (event: Event) => { if (inSidebar(event.target)) touched = performance.now(); };
const press = (event: Event) => { if (inSidebar(event.target)) { pressed = true; touched = performance.now(); } };
const release = () => { if (pressed) { pressed = false; touched = performance.now(); } };
const TOUCHES = ['pointermove', 'wheel', 'scroll', 'keydown'] as const;
const RELEASES = ['pointerup', 'pointercancel', 'dragend'] as const;
function listen(on: boolean) {
  const change = on ? document.addEventListener.bind(document) : document.removeEventListener.bind(document);
  for (const name of TOUCHES) change(name, touch, { capture: true, passive: true } as AddEventListenerOptions);
  change('pointerdown', press, { capture: true, passive: true } as AddEventListenerOptions);
  for (const name of RELEASES) change(name, release, { capture: true, passive: true } as AddEventListenerOptions);
}

/** 键盘的焦点在哪一栏的哪一行上（点出来的焦点不算）：那一行的路径；不在行上时 null */
function focused(): { column: string; path: string } | null {
  const row = document.activeElement?.closest<HTMLElement>('.row[data-path]');
  const column = row?.closest<HTMLElement>('.section[data-folder]')?.dataset.folder;
  return row && column && document.activeElement!.matches(':focus-visible') ? { column, path: row.dataset.path ?? '' } : null;
}

/** 每一栏里还没撤掉空文件夹的层（没有这样的层的栏不在里面） */
function unsettled() {
  const levels = new Map<string, { dir: string; kids: string[] }[]>();
  const folders = workspaceStore.get().folders;
  for (const [column, read] of Object.entries(foldersStore.get().levels)) {
    if (!folders[column]) continue;
    const own = Object.entries(read).flatMap(([dir, level]) => (level !== 'loading' && !('error' in level) && level.unsettled ? [{ dir, kids: level.folders.map(folder => folder.path) }] : []));
    if (own.length) levels.set(column, own);
  }
  return levels;
}

function tick() {
  const now = performance.now();
  const levels = unsettled();
  if (!levels.size) {
    clearInterval(timer);
    timer = 0;
    pressed = false;
    said.clear();
    listen(false);
    return;
  }
  const busy = pressed || now - touched < REST_AFTER || Boolean(dragSourceStore.get()) || Boolean(popoverStore.get()) || renamingNow();
  const focus = focused();
  const { expanded } = treeStore.get();
  for (const [column, own] of levels) {
    const working = busy || pickingIn(column);
    const words = own.map(({ dir, kids }) => ({
      dir,
      rest: !working && !(focus?.column === column && (!dir || focus.path.startsWith(`${dir}/`))),
      open: kids.filter(path => expanded[folderKey(column, path)]).slice(0, OPEN_MOST),
    }));
    const text = JSON.stringify(words);
    const before = said.get(column);
    if (before?.words === text && now - before.at < AGAIN) continue;
    said.set(column, { words: text, at: now });
    void api.folderSettle(column, WINDOW, words).catch(() => { /* 没说到：隔 AGAIN 再说 */ });
  }
}

/** 画着的一栏里有 unsettled 的层（模型的 unsettled，features/sidebar/columnWindow.ts）：开始看着有没有人在用（已经在看时什么也不做），直到没有这样的层 */
export function watchRest() {
  if (timer) return;
  touched = performance.now();
  listen(true);
  timer = window.setInterval(tick, EVERY);
}

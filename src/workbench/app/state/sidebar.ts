import { createStore } from '../lib/store';
import { clamp, storage } from '../lib/util';
import { KEYS } from '../../../shared/renamed-storage.mjs';
import { miniWindow } from '../windowKind';

/**
 * 侧栏状态。expanded / width / density 存在本机（KEYS.sidebar）。
 * 收起后的“浮出（peek）”逻辑也在这里：悬停 ≡ 或窗口左边缘浮出，离开 300ms 后收回；
 * 菜单开着或正在拖拽时通过 holdPeek() 保持不收回；从系统拖着文件来（浏览器自己的拖放，没有鼠标事件）时，filesOverSidebar 等几个函数管浮出和撑住。
 * 桌面版的小窗口（windowKind.ts，0.5.2）没有侧栏：一直当作收起，不浮出，展开、收起都不理，也不写 KEYS.sidebar 的 expanded
 * （各窗口共用的：小窗口一写，主窗口下次就收起了）；宽度、密度是设置 › 外观里明说的选择，照常写（它们不碰 expanded）。
 */
export const SIDEBAR_MIN = 216;
/** 最宽 480px */
export const SIDEBAR_MAX = 480;
/** 默认宽度（与 tokens.css 的 --sb-w 一致） */
export const SIDEBAR_DEFAULT = 270;
export type SidebarDensity = 'compact' | 'regular' | 'roomy';
const KEY = KEYS.sidebar;

interface SidebarState {
  expanded: boolean;
  width: number;
  density: SidebarDensity;
  peek: boolean;
  mobile: boolean;
  mobileOpen: boolean;
}

const mq = window.matchMedia('(max-width: 768px)');
type Layout = Pick<SidebarState, 'expanded' | 'width' | 'density'>;
function readLayout(): Layout {
  const saved = storage.get<Partial<Layout>>(KEY);
  return {
    expanded: saved?.expanded !== false,
    width: typeof saved?.width === 'number' && Number.isFinite(saved.width)
      ? clamp(saved.width, SIDEBAR_MIN, SIDEBAR_MAX) : SIDEBAR_DEFAULT,
    density: saved?.density === 'compact' || saved?.density === 'roomy' ? saved.density : 'regular',
  };
}

/** 这个窗口是桌面版的小窗口（模块载入时问一次：窗口的种类开窗口时就定了） */
const mini = miniWindow();

export const sidebarStore = createStore<SidebarState>({
  ...readLayout(),
  ...(mini ? { expanded: false } : {}),
  peek: false,
  mobile: mq.matches,
  mobileOpen: false,
});

const patch = (p: Partial<SidebarState>) => sidebarStore.set(s => ({ ...s, ...p }));

// Only an explicit choice writes. Peeking or resizing an older window must not
// overwrite newer settings from another window. The expanded flag seeds new
// windows, but an open window keeps its own choice of showing the sidebar.
function setLayout(change: Partial<Layout>) {
  if (mini && change.expanded !== undefined) return;
  storage.set(KEY, { ...readLayout(), ...change });
  patch(change.expanded === undefined ? change : { ...change, peek: false });
}
window.addEventListener('storage', event => {
  if (event.key !== KEY && event.key !== null) return;
  const { width, density } = readLayout();
  const current = sidebarStore.get();
  if (width !== current.width || density !== current.density) patch({ width, density });
});
mq.addEventListener('change', () => patch({ mobile: mq.matches, mobileOpen: false, peek: false }));

let peekTimer = 0;
let holdCount = 0;
/** 点击收起后，≡ 恰好出现在鼠标下方：要等鼠标离开一次才允许浮出 */
let suppressPeek = false;

export function setExpanded(expanded: boolean, { fromClick = false } = {}) {
  if (mini) return;
  if (sidebarStore.get().mobile) { patch({ mobileOpen: expanded }); return; }
  clearTimeout(peekTimer);
  if (!expanded && fromClick) suppressPeek = true;
  setLayout({ expanded });
}

export function toggleSidebar() {
  if (mini) return;
  const s = sidebarStore.get();
  if (s.mobile) patch({ mobileOpen: !s.mobileOpen });
  else setExpanded(!s.expanded);
}

export const setMobileOpen = (open: boolean) => { if (!mini || !open) patch({ mobileOpen: open }); };
export const setSidebarDensity = (density: SidebarDensity) => setLayout({ density });
export const setSidebarWidth = (w: number) => setLayout({ width: clamp(w, SIDEBAR_MIN, SIDEBAR_MAX) });

export function showPeek(delay = 60) {
  const s = sidebarStore.get();
  if (mini || s.mobile || s.expanded || suppressPeek) return;
  clearTimeout(peekTimer);
  peekTimer = window.setTimeout(() => patch({ peek: true }), delay);
}

export function hidePeek() {
  clearTimeout(peekTimer);
  if (sidebarStore.get().peek) patch({ peek: false });
}

const hovered = (id: string) => !!document.getElementById(id)?.matches(':hover');

export function scheduleHide(delay = 300) {
  clearTimeout(peekTimer);
  if (!sidebarStore.get().peek) return;
  peekTimer = window.setTimeout(() => {
    if (holdCount > 0) return;
    if (hovered('sidebar') || hovered('tbMenu') || hovered('sbEdge') || hovered('sbWebButton')) return;
    hidePeek();
  }, delay);
}

/** 离开触发区：已浮出则准备收回，否则取消还没触发的浮出 */
export function leavePeekTrigger() {
  if (sidebarStore.get().peek) scheduleHide();
  else clearTimeout(peekTimer);
}

export const cancelPeekTimer = () => clearTimeout(peekTimer);
export const clearSuppressPeek = () => { suppressPeek = false; };
export const isPeekSuppressed = () => suppressPeek;

/**
 * 从系统（资源管理器、访达）拖着文件到收起的侧栏上（0.5.2，docs/workbench.md「Files dropped into the sidebar」）。这是浏览器自己的拖放：
 * 拖动期间页面收不到鼠标事件（mouseenter 不发，:hover 也不更新），浮出和撑住不能靠悬停，靠拖放事件（Sidebar.tsx 听 dragenter、dragover、
 * dragleave、drop）：
 * - 碰到左边缘那一条（edge）：马上浮出，和光标停在那里一样，不额外等；
 * - 在那一条或侧栏上：撑住不收（和 holdPeek 一样）；
 * - 出了这两处、拖动取消了（Esc 时浏览器发 dragleave）：放开，300ms 后收回（scheduleHide）；
 * - 放下：再撑 AFTER_DROP（3 秒）。拖动刚结束时 :hover 还是旧的，马上按它判断，侧栏会在刚放进去的那一项亮起来时收掉；
 * - 拖动一结束，鼠标就会动：鼠标一真的动（movement 不是 0；布局变了以后浏览器补发的、位置不变的那种不算），:hover 就对了，放开，
 *   之后照平常：鼠标在侧栏上就留着，离开 300ms 后收回。这也兜住了取消时没有 dragleave 的浏览器；
 * - 鼠标在别的文档的框里（报告区）动，页面收不到，所以上面两条都不能只靠它：放下有 3 秒的时间，万一这几样都没来（拖动被系统吞了），
 *   下一次在页面上按下时也放开，不会一直撑着。
 */
const AFTER_DROP = 3000;
let filesRelease: (() => void) | null = null;
let afterDrop = 0;
const letGoFiles = () => {
  const release = filesRelease;
  filesRelease = null;
  clearTimeout(afterDrop);
  window.removeEventListener('pointerdown', letGoFiles, true);
  window.removeEventListener('mousemove', mouseMoved, true);
  release?.();
};
const mouseMoved = (e: MouseEvent) => { if (e.isTrusted && (e.movementX || e.movementY)) letGoFiles(); };

/** 拖着文件在收起的侧栏的左边缘（edge）或浮出的侧栏上；别的情形（钉着、手机宽度、小窗口）什么都不做 */
export function filesOverSidebar(edge: boolean) {
  const s = sidebarStore.get();
  if (mini || s.mobile || s.expanded) return;
  if (!filesRelease) {
    filesRelease = holdPeek();
    window.addEventListener('pointerdown', letGoFiles, true);
    window.addEventListener('mousemove', mouseMoved, true);
  }
  clearTimeout(afterDrop); // 放下以后又拖进来一批：还在拖，那 3 秒不算
  if (edge && !s.peek) {
    clearSuppressPeek(); // 拖着文件来是有意的，点击收起后「等鼠标离开一次」的规矩（≡ 恰好在鼠标下）不适用
    showPeek(0);
  }
}

/** 拖着文件出了边缘和侧栏，或拖动取消了 */
export const filesLeftSidebar = letGoFiles;

/** 文件放在侧栏上了：再撑 3 秒，或到鼠标动 */
export function filesDroppedOnSidebar() {
  if (!filesRelease) return;
  clearTimeout(afterDrop);
  afterDrop = window.setTimeout(letGoFiles, AFTER_DROP);
}

/** 保持浮出（返回释放函数） */
export function holdPeek(): () => void {
  holdCount++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holdCount = Math.max(0, holdCount - 1);
    scheduleHide();
  };
}

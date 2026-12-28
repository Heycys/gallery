import { useSyncExternalStore } from 'react';
import { themeStore } from './state/theme';
import { miniWindow } from './windowKind';
import './desktop-frame.css';

/**
 * 桌面版的标题栏（docs/desktop.md「The title bar」，docs/workbench.md「The title bar of the desktop app」）：
 * Windows、macOS 上桌面版的窗口没有系统的标题栏和菜单栏，工作台的顶栏（侧栏展开时还有侧栏头部那一行）就是标题栏：
 * 空着的地方按住能拖动窗口、双击最大化（系统做的：app-region: drag），按钮、菜单、面包屑照常点；
 * 窗口自己的三个按钮（最小化、最大化、关闭）叠在顶栏的右端（Windows，Window Controls Overlay），红绿灯在左端（macOS）：
 * 顶栏给它们让出地方（env(titlebar-area-*)，desktop-frame.css）。界面上没有返回、前进的按钮（用户 2026-12-16：菜单「视图」的「返回」「前进」、
 * 它们的快捷键和鼠标侧键照常走，desktopNav.ts）；侧栏头部第一行在 Windows 上和浏览器里一样（开关、字标 Gallery、搜索、新建），macOS 上不放字标。
 * 只在 window.galleryDesktop.titleBar 是 "overlay" 时（桌面版说的；比外壳旧的工作台没有这一段，外壳自己补几条规则，desktop/main/titlebar.cjs）；
 * 浏览器里、Linux 的桌面版（有系统的标题栏）什么都不变。
 */
interface FrameBridge {
  titleBar?: string;
  platform?: string;
  setTitleBar?: (options: { symbolColor: string; height: number; theme: 'light' | 'dark' | 'system'; menu: true }) => void;
}

const bridge = (): FrameBridge | null => {
  const api = (window as Window & { galleryDesktop?: FrameBridge }).galleryDesktop;
  return api && typeof api === 'object' && api.titleBar === 'overlay' ? api : null;
};

/** 这个窗口的标题栏是工作台画的（桌面版，Windows 和 macOS） */
export const desktopFrame = Boolean(bridge());

interface Overlay extends EventTarget {
  visible?: boolean;
  getTitlebarAreaRect?: () => DOMRect;
}
const overlay = (): Overlay | null => (navigator as Navigator & { windowControlsOverlay?: Overlay }).windowControlsOverlay ?? null;

/**
 * 窗口按钮占去的地方（CSS px）：左边（macOS 的红绿灯）、右边（Windows 的三个按钮）；没有叠着的按钮时（全屏、浏览器里）是 null。
 * macOS 上按标题栏可用区的宽算：改窗口大小时可用区的左边（titlebar-area-x）会在 92 和 85 之间来回跳几帧，宽一直不变
 * （0.5.1 的排查记录 5.1，Electron 45 在 macOS 27 上量的：宽 970 的窗口，可用区一直 878 宽，左边 92、85 交替），
 * 红绿灯让出的就是窗口的宽减去可用区的宽（92），右边没有按钮（是 0，不是跳出来的 7）。Windows 照旧按左边（0）和宽算
 */
function overlayRoom(): { left: number; right: number } | null {
  const wco = overlay();
  if (!desktopFrame || !wco?.visible || typeof wco.getTitlebarAreaRect !== 'function') return null;
  const rect = wco.getTitlebarAreaRect();
  if (!rect || rect.width <= 0) return null;
  if (bridge()?.platform === 'darwin') {
    const taken = Math.max(0, Math.round(window.innerWidth - rect.width));
    // 红绿灯在左边（可用区不从 0 开始）；从右往左排的系统语言下它们在右边（Electron 这时可用区从 0 开始）
    return rect.x > 0 ? { left: taken, right: 0 } : { left: 0, right: taken };
  }
  return { left: Math.max(0, Math.round(rect.x)), right: Math.max(0, Math.round(window.innerWidth - rect.x - rect.width)) };
}

/** 窗口按钮占去的地方（CSS px）：左边（macOS 的红绿灯）、右边（Windows 的三个按钮）；没有叠着的按钮时（全屏、浏览器里）都是 0 */
export function frameRoom(): { left: number; right: number } {
  return overlayRoom() ?? { left: 0, right: 0 };
}

/**
 * macOS：两端让出的地方不跟着 env(titlebar-area-*) 逐帧变（拖窗口下边时 env 的左边一帧 85、一帧 92，顶栏整条左右抖 7px，排查记录 5.1），
 * 用停下来以后量的（readRoom：窗口变大小、缩放、全屏进出，最后一次之后 50ms）写在 <html> 上：--frame-held-left、--frame-held-right
 * （desktop-frame.css 的 --frame-left、--frame-right 用它们）。量不到（还没有窗口按钮的地方、全屏）就去掉，样式表照旧用 env()（全屏时是 0）。
 * Windows 不用：窗口按钮在右边不跳，env() 本来就稳，照旧一个像素不变
 */
let holding = false;
let held = '';
const hold = () => {
  if (!holding) return;
  const seen = overlayRoom();
  const key = seen ? `${seen.left} ${seen.right}` : '';
  if (key === held) return;
  held = key;
  const style = document.documentElement.style;
  if (seen) {
    style.setProperty('--frame-held-left', `${seen.left}px`);
    style.setProperty('--frame-held-right', `${seen.right}px`);
  } else {
    style.removeProperty('--frame-held-left');
    style.removeProperty('--frame-held-right');
  }
};

const roomListeners = new Set<() => void>();
let room = { left: 0, right: 0 };
const readRoom = () => {
  hold();
  const next = frameRoom();
  if (next.left === room.left && next.right === room.right) return;
  room = next;
  for (const listener of roomListeners) listener();
};
/** 窗口按钮占去的地方，跟着它变（全屏进出、缩放、窗口变宽变窄） */
export function useFrameRoom() {
  return useSyncExternalStore(
    listener => { roomListeners.add(listener); return () => { roomListeners.delete(listener); }; },
    () => room,
  );
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** 一个颜色写成 #rrggbb（--icoPri 本来就是）；rgb() 也认；别的不认 */
function hexOf(color: string): string | null {
  const text = color.trim();
  if (HEX.test(text)) return text;
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(text);
  if (!rgb) return null;
  return `#${rgb.slice(1, 4).map(n => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`;
}

let said = '';
/**
 * 告诉外壳窗口按钮的样子：图标的颜色是顶栏图标的颜色（--icoPri，工作台自己的浅色、深色），高是顶栏的高（--topbar-h）；
 * 还有工作台的外观（theme：选过的浅色、深色，没选过是 system），外壳拿它当自己的（nativeTheme.themeSource：窗口的边框、
 * 窗口按钮悬停的灰底、Alt 弹出的菜单、右键菜单、离线页都跟工作台一个明暗；记下来，下次启动、新开的窗口一开始就是它，desktop/main/titlebar.cjs）；menu：拖窗口的地方的右键页面有自己的菜单（顶栏的 features/topbar/barMenu.tsx、
 * 侧栏头部的 features/sidebar/blankMenu.tsx），Windows 上外壳就不出系统的窗口菜单
 */
function tellShell() {
  const api = bridge();
  if (!api || typeof api.setTitleBar !== 'function') return;
  const style = getComputedStyle(document.documentElement);
  const symbolColor = hexOf(style.getPropertyValue('--icoPri'));
  const height = Math.round(parseFloat(style.getPropertyValue('--topbar-h')) || 44);
  const theme = themeStore.get().picked ?? 'system';
  if (!symbolColor) return;
  const key = `${symbolColor} ${height} ${theme} ${window.devicePixelRatio}`;
  if (key === said) return;
  said = key;
  try {
    api.setTitleBar({ symbolColor, height, theme, menu: true });
  } catch { /* 外壳不认：按钮照它自己的颜色 */ }
}

/**
 * 启动时（main.tsx，画第一帧之前）：<html> 加上 desktop-frame（和 desktop-win32 / desktop-darwin），样式表按它让出窗口按钮的地方、标出能拖动的地方；
 * 之后跟着外观（浅色、深色）、缩放和窗口按钮的地方变化告诉外壳。
 * 桌面版的小窗口（windowKind.ts，0.5.2）再加 gallery-mini（Linux 有系统的标题栏、没有 desktop-frame 时也加）：没有侧栏，顶栏左头是返回箭头
 */
export function startDesktopFrame() {
  if (miniWindow()) document.documentElement.classList.add('gallery-mini');
  const api = bridge();
  if (!api) return;
  const root = document.documentElement;
  root.classList.add('desktop-frame');
  if (api.platform === 'darwin' || api.platform === 'win32') root.classList.add(`desktop-${api.platform}`);
  holding = api.platform === 'darwin';
  hold();
  room = frameRoom();
  // 换外观：data-theme 由 state/theme.ts 的订阅写上，这一轮的订阅都跑完后（微任务）样式就是新的；不等下一帧（藏着的窗口没有帧）。
  // 窗口变大小、缩放、全屏进出：一阵里的最后一次之后说
  let queued = false;
  const soon = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; tellShell(); readRoom(); });
  };
  let timer = 0;
  const later = () => { clearTimeout(timer); timer = window.setTimeout(soon, 50); };
  themeStore.subscribe(soon);
  window.addEventListener('resize', later);
  overlay()?.addEventListener('geometrychange', later);
  // 一开始就说一次（外壳开窗口时用的是它记下的外观，对不上时按钮的颜色不等 50ms 就换过来）；--topbar-h 由顶栏在第一帧前写上（Topbar.tsx），
  // 50ms 后再看一次高
  soon();
  later();
}

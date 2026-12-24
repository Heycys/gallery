import { createStore } from '../lib/store';

/**
 * 一栏的视口窗口在别处要用到的几样（0.5.2 文件树 ⑤，docs/workbench.md「Local folder columns」；窗口本身在 features/sidebar/columnWindow.ts）：
 * - 每一栏画着的窗口（columnWindows）：定位、↑ ↓ 要滚到一行还没画出来的行时请它按模型里的位置滚过去（scrollTo），滚完那一行就画出来了；
 * - 拖着的那一行（dragSourceStore，useTreeDnd.ts 开始拖时记下、放下时清掉）：拖着时它一直画着，滚远了也不拿掉；
 * - 每一栏在看的那几行（columnAnchors：屏幕上的从上往下，再是上下最近的，各带着它所在的那一层；tree-rows.mjs anchorsFrom）：一层整个换了版本
 *   （分页读的层 stale）以后，按还在的第一行找到它的那一页（state/folders.ts），窗口再按它把滚动放回原处。不止最上面那一行（0.5.4）：它可能正好是一个
 *   空文件夹，这一层一次撤掉空的时它也走了。
 * 窗口没挂着（栏收着、这一栏不到 300 行时也挂着，只是不分窗口）时这里没有它
 */

export interface ColumnWindow {
  /** 滚到 key 那一行（block nearest：在上面就让它在最上面，在下面就让它在最下面，看得见就不动）；这一栏的模型里没有它时答 false */
  scrollTo(key: string): boolean;
}
export const columnWindows = new Map<string, ColumnWindow>();

/** 拖着的那一行：哪一栏（文件夹 id）、它的 key；没在拖时 null */
export const dragSourceStore = createStore<{ column: string; key: string } | null>(null);

/** 一栏在看的那几行（近的在前）：哪一种视图，每一行所在的那一层和它的 key */
export const columnAnchors = new Map<string, { view: 'documents' | 'all'; rows: { dir: string; key: string }[] }>();

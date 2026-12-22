import { DEFAULT_RATIO, DIVIDER, type PaneId } from './split';

/**
 * 侧栏的一页拖到报告区上时落在哪（用户 2026-12-17 第 71 条：按住页面项往右拖到编辑区，空间分区实现分屏 + 插入引用并存，0 秒等待，类似 VS Code；
 * docs/workbench.md「Dragging a page into the document」「Split view, the entries」）。纯函数：只按指针的位置和几个框算，不碰界面
 * （界面那一半在 features/sidebar/splitDrop.ts：从 DOM 读这些框、画蓝框、松手时打开；单元测试 tests/unit/drop-zones.mjs 用 esbuild 打包它）。
 * - 顶部（顶栏那一条，标签条出来时就是标签条所在的那一条）：开成新标签（tab）。拖的就是活动标签显示着的那一页时没有（松手什么也不变）。
 * - 一栏（没分屏）：左右边缘各占这一栏宽的 EDGE（28%）：在左侧、右侧分屏打开（side），蓝框盖住将要成为那一栏的那一半（DEFAULT_RATIO）；
 *   报告区窄到放不下两栏（folds：split.ts foldsAt，松手开出的分屏是折叠的，只看得见拖的这一页）时蓝框盖住整栏，和松手后看到的一样；
 *   中间：这一栏是能插页面块的 Gallery 文档或 Markdown（0.5.2 起）、这一行插得进（insert）时整个页面的框都交给页面（它在两块之间画一条横的插入线，松手插进一段放着页面引用块的段落；
 *   页面说那里插不进时，useTreeDnd.ts 把那一栏当成不能插的、改用下面的两半）；别的格式（PDF、
 *   图片、网页、代码、表格……）整栏按左右各一半当分屏的热区。拖的就是这一栏显示着的那一页（同一个文件、同一种视图）时开不到旁边：没有分屏的热区，
 *   能插的照旧整栏是插入。
 * - 分屏（两栏，或折叠了只显示焦点栏）：指针下的那一栏照它的格式套同样的规则：边缘、不能插页面块的整栏是「开在这一栏」（pane，蓝框盖住整栏，
 *   松手在这一栏开一个新标签，另一栏不动）；中间是 Gallery 文档或 Markdown 就插入。这一页已经显示在这一栏或另一栏（同一种视图）时开不过去：没有热区，能插的照旧插入。
 * - 只有插入的地方要在框里（页面那一层）；中间插不进的地方（指针在框外的提示条上、这一行插不进这份文档）和不能插的格式一样是两半（分屏时整栏），
 *   没有哪里松手什么也不做（拖的就是这一页时除外）；别的只看栏的框。
 */

/** 边缘的热区各占一栏宽的多少（用户说约 25%–30%，替他定 28%） */
export const EDGE = 0.28;

export interface DropRect { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** 一栏（看得见的）：它的框、页面的框（没有时 null）、能不能插页面块（页面会 drop-page）、拖的这一页能不能开到这一栏（opens） */
export interface DropPane {
  readonly pane: PaneId;
  readonly rect: DropRect;
  /**
   * 蓝框画在哪（不给就是 rect）：两栏并排时每栏一条顶栏（用户 2026-12-18 第 88 条），拖到一栏的顶栏上也算这一栏（rect 连着它），
   * 蓝框照旧从顶栏下面画起，和单栏时一样不盖住顶栏
   */
  readonly box?: DropRect;
  readonly frame: DropRect | null;
  /** 显示着能插页面块的文档（Gallery 文档、Markdown，页面说它收 drop-page） */
  readonly takes: boolean;
  /** 松手能在这一栏（没分屏时：旁边）打开拖的这一页：它不是这一栏、另一栏显示着的那一页（同一种视图） */
  readonly opens: boolean;
}

export interface DropScene {
  /** 分着两栏（折叠了也算：只看得见焦点栏） */
  readonly split: boolean;
  /** 没分屏、报告区窄到放不下两栏（split.ts foldsAt）：在一侧打开开出的是折叠的分屏，蓝框盖住整栏 */
  readonly folds?: boolean;
  /** 看得见的栏 */
  readonly panes: readonly DropPane[];
  /** 顶部那一条（顶栏或标签条所在的那一条）；没有、或它不占地方（整页多维表格浮在上面的那一种）时 null */
  readonly top: DropRect | null;
  /** 松手在顶部会开出（或换到）一个标签：拖的不是活动标签显示着的那一页 */
  readonly tab: boolean;
  /** 这一行能插进文档（和那份文档里输入「@」能选到的一样：useTreeDnd.ts linkablePage） */
  readonly insert: boolean;
  /** 这一行能开（一篇文档：不是文件夹、不是多选的整批、不是缺失的） */
  readonly open: boolean;
}

export type DropZone =
  /** 交给 pane 那一栏的页面：插入页面引用块（它画插入线） */
  | { readonly kind: 'insert'; readonly pane: PaneId }
  /** 没分屏：在左侧、右侧打开（box：将要成为那一栏的那一半） */
  | { readonly kind: 'side'; readonly side: 'left' | 'right'; readonly box: DropRect }
  /** 分屏：开在 pane 那一栏（box：那一栏） */
  | { readonly kind: 'pane'; readonly pane: PaneId; readonly box: DropRect }
  /** 顶部：开成新标签（box：那一条） */
  | { readonly kind: 'tab'; readonly box: DropRect };

const inside = (rect: DropRect, x: number, y: number) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;

/**
 * 宽 rect 的报告区分成两栏时左右两半（和分屏开出来的一样：左栏 DEFAULT_RATIO × (宽 − 分隔线)，右栏余下的）。不取整：分屏的左栏是
 * calc((100% − 分隔线) × 比例)，宽 1010 时是 504.5，取整的话蓝框比开出来的那一栏差半个像素（画的时候 splitDrop.ts 再放到整物理像素上）
 */
export function halvesOf(rect: DropRect): { left: DropRect; right: DropRect } {
  const room = rect.right - rect.left - DIVIDER;
  const left = room * DEFAULT_RATIO;
  return { left: { ...rect, right: rect.left + left }, right: { ...rect, left: rect.left + left + DIVIDER } };
}

/** 指针在 (x, y) 时落在哪；哪里都不是（侧栏、什么也不会发生的地方）时 null */
export function dropZoneAt(x: number, y: number, scene: DropScene): DropZone | null {
  if (scene.top && inside(scene.top, x, y)) return scene.open && scene.tab ? { kind: 'tab', box: scene.top } : null;
  const at = scene.panes.find(one => inside(one.rect, x, y));
  if (!at) return null;
  const { rect } = at;
  const width = rect.right - rect.left;
  const edge = width * EDGE;
  const side: 'left' | 'right' | null = x < rect.left + edge ? 'left' : x >= rect.right - edge ? 'right' : null;
  // 插入：能插的这一栏、指针在它的页面上（边缘之外；开不过去时整栏都是）
  const inserts = at.takes && scene.insert && Boolean(at.frame && inside(at.frame, x, y));
  const opens = scene.open && at.opens;
  if (!opens) return inserts ? { kind: 'insert', pane: at.pane } : null;
  if (side === null && inserts) return { kind: 'insert', pane: at.pane };
  if (scene.split) return { kind: 'pane', pane: at.pane, box: at.box ?? rect };
  const half = side ?? (x < rect.left + width / 2 ? 'left' : 'right');
  return { kind: 'side', side: half, box: scene.folds ? rect : halvesOf(rect)[half] };
}

/** 两个落点一样（同一种、同一栏或同一边）：指针在同一个热区里移动时不重画 */
export function sameZone(a: DropZone | null, b: DropZone | null) {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'insert' && b.kind === 'insert') return a.pane === b.pane;
  if (a.kind === 'side' && b.kind === 'side') return a.side === b.side && sameRect(a.box, b.box);
  if (a.kind === 'pane' && b.kind === 'pane') return a.pane === b.pane && sameRect(a.box, b.box);
  return a.kind === 'tab' && b.kind === 'tab' && sameRect(a.box, b.box);
}
const sameRect = (a: DropRect, b: DropRect) => a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;

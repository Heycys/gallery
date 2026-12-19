import { paneFrame } from '../../session/frames';
import { navStore, openInPane } from '../../state/navigation';
import { dropZoneAt, sameZone, type DropPane, type DropRect, type DropScene, type DropZone } from '../../state/dropZones';
import { foldsAt, otherSlot, splitStore, type PaneId } from '../../state/split';
import { blocksPairedView, openToSideAt } from '../../state/splitNav';
import { openInNewTab } from '../../state/tabOpen';
import { docTabs, identityOf, type TabTarget } from '../../state/tabs';

/**
 * 侧栏的一页拖到报告区上（用户 2026-12-17 第 71 条：空间分区实现分屏 + 插入引用并存，0 秒等待，类似 VS Code；docs/workbench.md
 * 「Dragging a page into the document」「Split view, the entries」）的界面那一半：从 DOM 读出各栏、顶栏的框（sceneOf），交给 state/dropZones.ts 算落点，
 * 画蓝框（showZone），松手时打开（openAtZone）。拖动本身、插入页面块（drop-page）照旧在 useTreeDnd.ts。
 * - 落点框（.split-drop，split.css）：用户 2026-12-18 第 85 条，没有边框的一块淡蓝（主按钮的淡蓝底 --btnPriBg），圆角和浮出的卡片一样（顶部那一条用控件的），
 *   离它盖住的那一块 INSET 像素；四边落在整物理像素上（125%、150%、200% 都是），不在页面上留半个像素的毛边。指针进了热区，同一次 pointermove 里就画好
 *   （不等、不淡入：第 71 条的 0 秒等待）；从一个热区换到另一个热区时直接换到那一边（不滑过去，原来的 .glide 拿掉了）；离开热区、松手、取消时就收起。
 * - 打开：没分屏的左边缘、右边缘（side）= 在左侧、右侧打开（splitNav.ts openToSideAt），分屏时的一栏（pane）= 在那一栏开一个新标签（openInPane，
 *   intent new：另一栏不动，原来那一栏的标签照旧留在标签条上），顶部（tab）= 开成新标签（tabOpen.ts openInNewTab，和桌面版的 Ctrl+点击一样：已经开着的换过去）。
 */

/** 蓝框离它盖住的那一块几个像素（圆角露得出来） */
export const INSET = 4;

const rectOf = (node: Element): DropRect => {
  const r = node.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

/** 一个文档的条目（~fp-<文件夹 id>/<文件 id>）的文档视图：拖的那一页松手后会开成什么 */
const docOf = (entry: string): TabTarget => ({ kind: 'document', slug: entry });
const faceOf = (target: TabTarget | null | undefined) => (target?.kind === 'document' ? target.face ?? null : null);
/** 目标 shown 就是 entry 的文档视图（同一个文件、同一种视图） */
const showsIt = (shown: TabTarget | null | undefined, entry: string) => Boolean(shown) && identityOf(shown!) === identityOf(docOf(entry)) && faceOf(shown) === null;

/**
 * 现在的报告区：看得见的栏（折叠时只有焦点栏）、各自能不能插页面块（takes：useTreeDnd.ts 的 takesPages）、拖的 entry 能不能开到那里，
 * 顶部那一条（顶栏占地方时：整页多维表格浮在上面的那一种 .tb-full 不算），insert：这一行插得进文档（linkablePage）。
 * 顶栏在各自那一栏的最上面（每栏一条顶栏，用户 2026-12-18 第 88 条，features/topbar/barPane.ts）：单栏、折叠成一栏时看得见的那一条照旧是顶部
 * （开成新标签），栏的框从它下面算起，和以前一样；两栏并排时没有单独的顶部，每栏的框连着它自己的顶栏（拖到一栏的顶栏、标签条上也是开在那一栏），
 * 蓝框照旧从它的顶栏下面画起（box）
 */
export function sceneOf(entry: string | null, insert: boolean, takes: (pane: PaneId) => boolean): DropScene {
  const split = splitStore.get();
  const focused = navStore.get().current;
  const shownIn = (pane: PaneId): TabTarget | null => (pane === split.focus ? focused : split.other?.pane === pane ? split.other.target : null);
  const panes: DropPane[] = [];
  const sideBySide = split.other !== null && !split.folded;
  let top: DropRect | null = null;
  for (const node of document.querySelectorAll<HTMLElement>('.report-panes > .report-pane[data-pane]')) {
    const pane = node.dataset.pane as PaneId;
    if ((pane !== 'a' && pane !== 'b') || node.inert || getComputedStyle(node).visibility === 'hidden') continue;
    const frame = paneFrame(pane);
    const live = frame && !frame.inert ? frame : null;
    // 单栏时保留当前页，分屏时保留落点的另一栏（折叠着也算）。多标签时不能和保留栏的源码并排。
    const kept = split.other ? shownIn(otherSlot(pane)) : focused;
    const opens = Boolean(entry && !showsIt(shownIn(pane), entry) && !showsIt(kept, entry) && !blocksPairedView(kept, docOf(entry)));
    const bar = node.querySelector<HTMLElement>(':scope > header.topbar');
    const strip = !sideBySide && bar && !bar.classList.contains('tb-full') ? rectOf(bar) : null;
    if (strip) top = strip;
    const whole = rectOf(node);
    const own = sideBySide && bar && !bar.classList.contains('tb-full') ? rectOf(bar) : null;
    panes.push({ pane, rect: strip ? { ...whole, top: strip.bottom } : whole, ...(own ? { box: { ...whole, top: own.bottom } } : {}), frame: live ? rectOf(live) : null, takes: Boolean(live) && takes(pane), opens });
  }
  // 还没有栏的时候（读文档列表、没有文档）顶栏在报告区上面
  const lone = top || sideBySide ? null : document.querySelector<HTMLElement>('.main > header.topbar');
  if (lone && !lone.classList.contains('tb-full')) top = rectOf(lone);
  const active = docTabs.store.get().tabs.find(tab => tab.id === docTabs.store.get().active) ?? null;
  const tab = Boolean(entry) && !(active && identityOf(active.target) === identityOf(docOf(entry!)));
  // 没分屏、报告区放不下两栏：在一侧打开开出的是折叠的分屏（只看得见拖的这一页），蓝框盖住整栏
  const area = document.querySelector<HTMLElement>('.report-panes');
  const folds = split.other === null && Boolean(area) && foldsAt(area!.getBoundingClientRect().width);
  return { split: split.other !== null, folds, panes, top, tab, insert, open: Boolean(entry) };
}

/**
 * 指针在 (x, y) 时的落点（sceneOf 现读，拖动中栏会变：分屏、折叠、换页）。指针下最上面的东西要在 .main 里：收起的侧栏浮出来盖在报告区上、
 * 对话框、提示条上都不算（拖动时页面的框不接指针，影子和蓝框也不接，所以看到的是栏、顶栏本身）
 */
export function zoneAt(x: number, y: number, entry: string | null, insert: boolean, takes: (pane: PaneId) => boolean): DropZone | null {
  if (!document.elementFromPoint(x, y)?.closest('.main')) return null;
  return dropZoneAt(x, y, sceneOf(entry, insert, takes));
}

let box: HTMLDivElement | null = null;
let drawn: DropZone | null = null;

/** 桌面版窗口的按钮占的宽（desktop-frame.css）：Windows 右上角三个按钮（--frame-right）、macOS 左上角的红绿灯（--frame-left）；顶部的蓝框不伸到它们下面 */
const frameSide = (name: '--frame-left' | '--frame-right') => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || 0;

/**
 * 画出落点 zone 的落点框（插入、没有落点时收起：插入线是页面自己画的）。同一个落点不重画；换到另一个热区时直接换过去（不滑，第 85 条）
 */
export function showZone(zone: DropZone | null) {
  if (sameZone(zone, drawn)) return;
  drawn = zone;
  if (!zone || zone.kind === 'insert') {
    if (box) { box.hidden = true; delete box.dataset.zone; }
    return;
  }
  if (!box) {
    box = document.createElement('div');
    box.className = 'split-drop';
    box.setAttribute('aria-hidden', 'true');
    box.hidden = true;
    document.body.appendChild(box);
  }
  const ratio = window.devicePixelRatio || 1;
  const snap = (value: number) => Math.round(value * ratio) / ratio;
  const area = zone.box;
  // 顶部那一条：两头让开窗口的按钮（侧栏收起时顶栏从窗口左边开始，macOS 的红绿灯在它左端）
  const right = zone.kind === 'tab' ? Math.min(area.right, window.innerWidth - frameSide('--frame-right')) : area.right;
  const left = snap((zone.kind === 'tab' ? Math.max(area.left, frameSide('--frame-left')) : area.left) + INSET);
  const top = snap(area.top + INSET);
  const width = Math.max(0, snap(right - INSET) - left);
  const height = Math.max(0, snap(area.bottom - INSET) - top);
  // left、top 放（不用 transform）：200% 下 translate 到半个 CSS 像素、宽带半个 CSS 像素的框，Chrome 画出来右边多一个物理像素（量过：
  // 779.5 起、宽 496.5 的框画到 2553，left 放的画到 2552），分屏右栏的蓝框就离窗口右边 3.5px、比左边少半个像素
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  box.style.width = `${width}px`;
  box.style.height = `${height}px`;
  box.dataset.zone = zone.kind === 'side' ? `side-${zone.side}` : zone.kind === 'pane' ? `pane-${zone.pane}` : 'tab';
  box.hidden = false;
}

/** 松手：在落点打开 entry（插入不在这里：useTreeDnd.ts 照旧发 drop-page）。回打开了没有 */
export function openAtZone(zone: DropZone, entry: string): Promise<boolean> {
  const target = docOf(entry);
  if (zone.kind === 'side') return openToSideAt(target, zone.side);
  if (zone.kind === 'pane') return openInPane({ kind: 'document', slug: entry }, zone.pane, { intent: 'new' });
  if (zone.kind === 'tab') return openInNewTab(target);
  return Promise.resolve(false);
}

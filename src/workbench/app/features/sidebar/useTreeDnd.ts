import { useEffect, type RefObject } from 'react';
import { clamp } from '../../lib/util';
import { can } from '../../session/sessionStore';
import { paneFrame } from '../../session/frames';
import { bindPane, panesShown, paneState, type PaneHandle, type SessionState } from '../../session/panes';
import { clearSuppressPeek, holdPeek, showPeek, sidebarStore } from '../../state/sidebar';
import { setExpandedKey, toggleExpandedKey } from '../../state/tree';
import { folderKey } from '../../state/folders';
import { columnModel, levelOrderOf } from '../../state/treeModel';
import { dragSourceStore } from '../../state/columnWindow';
import type { OrderMove } from '../../workspace/api';
import { moveColumn, moveExtensionEntry, moveFolderEntry, moveFolderEntryAcross, orderFolderRows, placeFavorite } from '../../workspace/commands';
import { ICONS } from '../../components/icons';
import { t } from '../../../../shared/i18n/index.mjs';
import { columnTitle, workspaceStore } from '../../workspace/store';
import { projectItem } from '../../../../shared/workspace-address.mjs';
import { collectionKey } from '../../state/collections';
import { addToCollection, moveInCollection, nestCollection, orderCollection } from '../../workspace/collections';
import { coveredIn, keysOf, pickingIn, selectionStore, togglePick } from '../../state/selection';
import { movePicks, pickedSet, type BatchPlace } from '../../workspace/batch';
import { keyKind, placeKeys } from '../../../../shared/selection.mjs';
import { END, HEAD, allIn, docRef, nameOf, parentOf, refKey, type DragFrom, type DropAt } from '../../../../shared/tree-rows.mjs';
import type { DropZone } from '../../state/dropZones';
import type { PaneId } from '../../state/split';
import { registerNamed } from './SidebarAllFiles';
import { openAtZone, showZone, zoneAt } from './splitDrop';
import { dragOutShell, isDesktop, listenOwn, outPaths, outsideWindow, preparedOk, saveShowing, sayRefused, webHintOnce, type DragOutShell, type OutSource, type Prepared, type Started } from './dragOut';

/**
 * 侧栏拖拽：
 * - 文件夹里的文档拖进「收藏」= 收藏；收藏里的条目只能在收藏内排序
 * - 拖一栏的标题 = 调整栏的顺序：落在一栏的上半 / 下半 = 放到它前 / 后（文件夹的栏、扩展提供的栏的标题都能拖）；
 *   扩展一级条目（data-scope="ext"）只能在本栏内前后插入，整棵子树一起移动，顺序写回 sidebar.json（docs/workbench.md「Extension columns」）
 * - 悬停在收着的文件夹、合集里的一项中间 700ms 自动展开；靠近上下边缘自动滚动；按 Esc 取消
 * - 文档条目拖出侧栏、到右边的报告区上：不再是排侧栏，按指针在哪一块定落点（用户 2026-12-17 第 71 条：空间分区实现分屏 + 插入引用并存，0 秒等待，
 *   类似 VS Code；落点怎么算在 state/dropZones.ts，蓝框和松手后的打开在 ./splitDrop.ts）：
 *   - 一栏的左右边缘（各 28% 宽）：在左侧、右侧分屏打开，蓝框盖住将要成为那一栏的那一半；分屏时是指针下的那一栏（开在那一栏，另一栏不动）；
 *     顶部那一条（顶栏，标签条出来时就是它）：开成新标签；
 *   - 中间：显示着 Gallery 文档或 Markdown（页面会 drop-page）时整个页面都是插入：页面在两块之间画一条横的插入线（标题上是第一块前面，最后一块下面是它后面），
 *     松手插进一段放着这一页的页面块的段落（页面块和在那里输入「@」选这一页一样）；页面说哪里插不进（Sheet 的选项卡那一行这种），那一点照两半分屏；
 *     别的格式整栏左右各一半是分屏的热区。
 *   拖动期间 iframe 不接收鼠标（report.css：body.dragging iframe），指针一直是这里的；指针在插入的那一块上时用会话的 drop-page
 *   告诉页面它在框里的位置，页面在那里画插入线，松开时插入（editor/page/page-drop/）。浮出来的侧栏（侧栏收起时）在拖出侧栏以后收回去，不盖住报告区左边。回到侧栏又是排侧栏；
 *   文件夹那一行、栏和扩展的条目、多选的整批不会变成插入，也不分屏（docs/workbench.md「The sidebar」）。分屏（SV8）时插进指针下面那一栏的页面（它显示着文件夹里的文档、
 *   页面会 drop-page 时），不是焦点栏的：over、leave、drop 都发给进那一栏时绑定的页面（bindPane 的句柄），换到另一栏先跟上一栏说 leave
 * - 本地文件夹的条目（data-scope="folder"，阶段 P6，docs/folders.md「Dragging」）在本地文件夹的栏里拖（3p 起也能拖进另一个本地文件夹的栏：
 *   落在那一栏的文件夹那一行、标题、两行之间 = 真的移到那个文件夹里，commands.ts moveFolderEntryAcross；Gallery 的栏、扩展的栏、单独打开的文件不是落点），
 *   拖着时影子上的徽标写「移动文件」（移到别的文件夹），照用户确认的合集设计稿（9.7 第 7 条）；同一个文件夹里换顺序不出徽标，只有插入线
 *   （用户 2026-12-17 第 38 条：“拖动侧栏的页面项的时候，把那个胶囊字的调整位置去掉”；原来写「调整位置」）。影子下面不带任何字（用户 2026-12-18 第 86 条：
 *   “不要每次都喜欢在页面项残影的下面再带一个提示文字！！这个会淡出后面的蓝色线什么的”；原来那一行写「移到「归档」」「成为「方案」的子页面」「连同 N 个子页面」，
 *   拿掉了），落在哪看插入线和淡蓝的那一行。
 *   同一栏里：
 *   落在同一个文件夹里两行之间 = 只改显示顺序（存在 Gallery 的数据目录，不动文件）；落在另一个文件夹里两行之间、文件夹那一行上、
 *   栏的标题上（= 根目录）= 真的移动文件（文件夹也一样），放在落下的位置。文档落在文档那一行的上 / 下半 = 插到前 / 后，落在文件夹那一行上 = 放进它；
 *   文件夹落在文件夹那一行的上 / 下 25% = 插到前 / 后（展开着的下沿 = 它里面的第一个），中间 = 放进它，落在文档那一行上 = 放进那篇文档所在的文件夹。
 *   文件夹在前、文档在后（各自排顺序），文件夹不能拖进它自己里面；悬停在收着的文件夹上 700ms 自动展开
 * - 多选里（state/selection.ts）按在一行选中的行上拖（batch-drag，批量文件计划 3.8，docs/folders.md「Dragging」）：拖的是整批选中的。影子写「N 项」，
 *   落点照按下的那一行的认法（文档挨着文档、文件夹挨着文件夹），选中的行和选中的文件夹里面的都不是落点；徽标照旧「移动文件」（只排顺序的不出徽标），影子下面没有字。
 *   都在同一层、又落回这一层两行之间 = 只排顺序（folder/order 一次给整层的新顺序，不动文件）；落在文件夹那一行上、别的文件夹的两行之间 = 移进去
 *   （workspace/batch.ts movePicks，和「移动到…」同一套预检、执行、结果、撤销，落在两行之间的再排顺序）；落到另一栏 = 跨栏（全是没登记的文件时那一栏不是落点，
 *   徽标说为什么）；收藏、合集不是落点，也不插进文档。不在多选里、拖的是一行没选中的行（随选中的文件夹一起的也是）：和原来一样只拖这一行
 * - 拖出窗口（0.5.2，./dragOut.ts，docs/workbench.md「Dragging rows out of the window」）：指针出了窗口（页面的可见区域外），影子淡下去（[data-leaving]），
 *   落点、插入线、蓝框都收起来；回到窗口里照常。桌面版（外壳有 prepareFileDrag、startFileDrag）拖的是文件夹里的东西时（文档、文件夹、「全部文件」里的其他文件、
 *   多选的整批、收藏和合集里的一篇），拖起来那一刻请外壳核对路径；按着键出了窗口就交给系统（startFileDrag），影子收起，这次拖动“挂起”：拖着的行还淡着、
 *   文档的框照旧不接指针，交出去以后的 pointerup、pointercancel 都不结束它。系统的拖动拖回这个窗口：认出是自己的文件（./dragOut.ts listenOwn），
 *   拖放事件的坐标喂同一套 computeDrop、overMain，松开照常提交（finish(true)），侧栏收着时到了左边缘就浮出来。结束：Windows 外壳回答以后再等 2 秒（页面的 drop
 *   可能后到）；macOS 等下一次不按键的指针移动，最多 60 秒。请外壳开始 0.3 秒以后还收到按着键的指针移动：系统拖动没接上，当没交出去，接着在窗口里拖（后备）。
 *   在窗口外松开（没交出去的）：什么都不改；外壳没让拖出时说为什么，网页版第一次时说怎么办。「全部文件」里没登记的文件、侧栏不列的文件夹那一行（data-scope="entry"）
 *   只在桌面版能拖：窗口里没有落点，只能拖出窗口
 */
type Target =
  | { type: 'extension'; ref: string; pos: 'before' | 'after'; el: Element; level: number; linePos: 'before' | 'after' }
  | { type: 'fav'; ref: string | null; pos: 'before' | 'after'; el: Element; level: number; linePos?: 'before' | 'after' }
  | { type: 'column'; index: number; el: Element; level: number; linePos: 'before' | 'after' }
  // 本地文件夹：dir 是落进的文件夹（根是 ""）；before / after 是挨着 ref（文档的 id、文件夹的名字）那一行，start / end 是那一层的第一个 / 最后，inside 是放进去不定位置
  // folder：落进的是另一个本地文件夹（它的 fp- id，3p）；没有时是它自己那一个
  // under（子页面，S3）：落在一页那一行的中间，成为它的子页面（它的文件 id；dir 是它的同名文件夹，可能还没有）
  | { type: 'folder'; dir: string; pos: 'before' | 'after' | 'start' | 'end' | 'inside'; ref?: string; el: Element; level: number; linePos?: 'before' | 'after'; folder?: string; under?: string }
  // 合集（3b）：放进合集 collection（顶层的或子合集），挨着 ref 那一项（before / after），放进它下面（inside 不定位置、inside-start 第一个），
  // ref 为 null 时是它自己那一层的第一个 / 最后
  | { type: 'coll'; collection: string; ref: string | null; pos: 'before' | 'after' | 'inside' | 'inside-start' | 'start' | 'end'; el: Element; level: number; linePos?: 'before' | 'after' }
  // 拖合集那一行：放到合集区里的第 index 个（拿掉它之后数）；拖子合集：拿出来，成为合集区里的第 index 个
  | { type: 'collOrder'; index: number; el: Element; level: number; linePos: 'before' | 'after' }
  // 拖合集那一行到另一个合集（或子合集）那一行的中间：放进去，成为它的子合集（2026-12-13）
  | { type: 'collNest'; to: string; el: Element; level: number; linePos?: 'before' | 'after' }
  // 不能放（合集里的一项拖到文件夹的栏上）：不画线、不变色，影子上的徽标写「不能放进文件夹」
  | { type: 'no'; el: Element; level: number; linePos?: 'before' | 'after' };

/** 在文档上时影子的左上角离指针多远（右下方，在指针图标之外） */
const GHOST_BESIDE = 16;

/**
 * 拖到文档上时（插入页面块）：哪个框、绑定的那一栏的页面（here）、拖的是那份文档的工作区里的哪一页，在等页面回答的那一次之后还没发的位置；
 * refused：页面上一次回答说那里插不进（over 的 takes 是 false：一份 Sheet 的选项卡那一行这种地方，或者它没在编辑），那一点就当成不能插的那一栏，
 * 照两半分屏（state/dropZones.ts），页面照样跟着指针问
 */
interface Insert { frame: HTMLIFrameElement; here: PaneHandle; page: string; busy: boolean; next: { x: number; y: number } | null; refused: boolean }

/** 拖着的本地文件夹的条目：哪一栏（fp- id）、它的相对路径、是不是文件夹、文档的文件 id；kids、kidsCount：拖的是一页，它的同名文件夹（子页面跟着它走）和里面有几篇 */
/** 还没有文件 id 的文档（0.5.4，docs/folders.md「Files used」）没有 doc：放下时先按路径登记（known），拖着时不登记 */
interface FolderDrag { id: string; path: string; dir: boolean; doc?: string; kids?: string; kidsCount?: number }

/**
 * 拖着整批选中的（batch-drag）：几项（count）、它们的路径（paths）、选中的文件夹（dirs）、每一项所在的文件夹（parents）、文档的文件 id（docs）；
 * （还没有的是它那一行的 key：tree-rows.mjs docRef）；docs、dirs 按屏幕上的先后（收着的文件夹里的排在后面，按选进来的先后）。loose：全是没登记的文件（只能在同一栏里移动，计划 D11）；
 * rows：拖着时淡下去的那几行（选中的、随文件夹一起的）
 */
/** kids：选中的页面的同名文件夹（子页面随它一起：不是落点，S3） */
interface ManyDrag { count: number; paths: ReadonlySet<string>; dirs: string[]; kids: string[]; parents: ReadonlySet<string>; docs: string[]; loose: boolean; rows: HTMLElement[] }

/** 等系统拖动结束：Windows 外壳回答以后再留多久（页面的 drop 走另一条路，可能后到）；macOS 最多等多久（系统不说）；请外壳开始以后多久还收到按着键的移动算没接上；外壳的核对多久算过期（外壳留 60 秒） */
const HOLD_AFTER_END = 2000;
const HOLD_MOST = 60_000;
const LATE_MOVES = 300;
const CHECK_KEPT = 55_000;

/** 交给系统以后（桌面版拖出）：since 请外壳开始的时刻，paths 交出去的真实路径，answer 外壳的回答（undefined：还没回答），fallback 系统拖动没接上、接着在窗口里拖，
 * up 交出去以后松过键，timer 等结束的计时，stopOwn 拆掉认回来的文件的监听 */
interface Handed { since: number; paths: string[]; answer?: Started | null; fallback?: boolean; up?: boolean; timer?: number; stopOwn: () => void }
/** 桌面版拖出：外壳，核对（什么时候问的，回答：undefined 还没回来），交给系统以后的状态；spent：交过一次（没开始、没接上、结束了），这次拖动不再交 */
interface OutState { shell: DragOutShell; check: { at: number; answer: Prepared | null | undefined }; handed?: Handed; spent?: boolean }

interface DragState {
  id: string;
  kind: 'fav' | 'column' | 'extension' | 'folder' | 'coll' | 'collection' | 'entry';
  /** 「全部文件」里侧栏不列的一行（data-scope="entry"，只在桌面版拖：窗口里没有落点，只拖得出窗口）：哪一栏（fp- id）、相对路径 */
  entry?: { id: string; path: string };
  /** 最近一次指针事件按着的键（PointerEvent.buttons；没记时当按着左键） */
  buttons?: number;
  /** 指针在窗口外：影子淡着、落点收着 */
  leaving?: boolean;
  /** 拖出窗口带得出去的那几项在电脑上的路径（./dragOut.ts outPaths）；null：拖不出去（栏的标题、扩展的条目、合集、缺失的…） */
  outPaths?: string[] | null;
  /** 桌面版拖出的状态 */
  out?: OutState;
  /** 本地文件夹的条目 */
  folder?: FolderDrag;
  /** 多选里按在一行选中的行上：拖的是整批（folder 是按下的那一行，落点照它的认法） */
  many?: ManyDrag;
  /** 合集里的一项（3b）：它所在的合集（子合集的是它上面那一个）、它的键；sub：它是子合集 */
  coll?: { collection: string; item: string; sub?: boolean };
  extension?: { id: string; entry: string; baseOrder: string[] };
  srcRow: HTMLElement;
  sx: number; sy: number;
  lastX: number; lastY: number;
  started: boolean;
  target: Target | null;
  ghost?: HTMLElement;
  /** 本地文件夹的条目：影子上的徽标（移动文件；只排顺序时没有） */
  badge?: HTMLElement;
  offX?: number; offY?: number;
  raf?: number;
  expandTimer?: number;
  release?: () => void;
  /** 能插进显示着的文档的页（它的文件 id）；null：这一行插不进去 */
  page?: string | null;
  into?: Insert;
  /** 能在报告区里打开的一页（它的条目 ~fp-<文件夹 id>/<文件 id>：分屏、开新标签）；null：这一行开不了（文件夹、整批、缺失的） */
  open?: string | null;
  /** 指针现在在报告区的哪个落点（插入、在一侧打开、开在一栏、顶部开新标签）；不在报告区上时 null */
  zone?: DropZone | null;
}

/**
 * 拖着的这一行在显示着的文档里能链接到的页面，和那份文档里输入「@」能选到的一样：它的文件 id。显示着的文件夹文档（5a-N）的「@」列出每个登记了的
 * 文件夹里的文档（跨文件夹也行），所以拖来的是这样一篇（文件夹那一栏里的文档行、收藏里的、合集里的）就给它的文件 id，页面再按「@」的列表核对
 * （附件不收）；文件夹那一行、缺失的、栏、扩展的条目，显示着的是自定义页或页面不会 drop-page 时：null
 */
function linkablePage(d: DragState): string | null {
  if (!panesShown().some(pane => takesPages(paneState(pane)))) return null; // 哪一栏都插不进（分屏时任一栏能插就算，落在哪一栏由 dropZones.ts 看）
  if (d.folder && isNamed(d.folder)) return null; // 还没有文件 id 的（start 里先登记能插的那几种）
  return folderEntry(openableEntry(d))?.slug ?? null;
}

/**
 * 拖着的这一行能开在报告区里的一页（分屏、新标签：用户 2026-12-17 第 71 条）：文件夹那一栏里的文档行、收藏里的、合集里的文档（不缺失的），
 * 给它的条目 ~fp-<文件夹 id>/<文件 id>；文件夹那一行、多选的整批、栏、扩展的条目、子合集：null
 */
function openableEntry(d: DragState): string | null {
  const { kind, id } = d;
  if (d.many) return null;
  if (d.folder && isNamed(d.folder)) return id; // 还没有文件 id 的：它的路径，放下时先登记（finish）
  const entry = kind === 'folder' ? (d.folder && !d.folder.dir ? id : null)
    : kind === 'fav' ? (d.srcRow.classList.contains('fav-missing') ? null : id)
    : kind === 'coll' ? (d.srcRow.classList.contains('coll-missing') ? null : d.srcRow.dataset.entry ?? null)
    : null;
  return folderEntry(entry) ? entry : null;
}

/** 文件夹里一篇文档在工作台里的条目（~fp-<文件夹 id>/<文件 id>）：它的 projectItem；别的（自定义页、扩展的条目）null */
function folderEntry(entry: string | null | undefined) {
  const item = projectItem(entry);
  return item && item.ws.startsWith('fp-') ? item : null;
}

/**
 * 这一栏显示着文件夹里的 Gallery 文档或 Markdown、页面会 drop-page（能插页面块）。先看侧栏知道的格式：知道、又不是这两种的不算（拖到它中间是分屏的热区，
 * 用户 2026-12-17 第 71 条）；不知道格式的（侧栏还没读到）照页面说的。Markdown 的页面和 Gallery 文档是同一个编辑器，052-md-links 起它的
 * profile 有 mentions，拖到它中间和 Gallery 文档一样插页面块，写法和在那一页输入「@」选它一样（[标题](地址)<!-- gallery:mention -->，
 * Obsidian 库里的也是）。0.5.2 以前侧栏知道它是 Markdown 以后就不问它（中间是分屏），还没读到格式的那一瞬间又会插入，同一个动作的结果看时机
 */
const takesPages = (state: SessionState) => {
  if (!state.slug || state.slug.startsWith('@') || !folderEntry(state.slug) || !can('drop-page', state)) return false;
  const format = workspaceStore.get().reports[state.slug]?.format;
  return !format || format === 'gallery-html' || format === 'markdown';
};

/** 窗口里的一点在框里的位置（页面的窗口坐标） */
function inFrame(frame: HTMLIFrameElement, x: number, y: number) {
  const r = frame.getBoundingClientRect();
  return { x: x - r.left - frame.clientLeft, y: y - r.top - frame.clientTop };
}

/**
 * 模型给的落点那一行（spot：一行的 key，栏的标题 HEAD，最后一行下面 END）在这一栏的页面上的元素：画插入线、铺淡蓝用（src/shared/tree-rows.mjs resolveDrop）
 */
function spotElement(section: HTMLElement, spot: string) {
  if (spot === HEAD) return section.querySelector<HTMLElement>(':scope > .sec-head');
  if (spot === END) return section.querySelector<HTMLElement>(':scope > .tree');
  return section.querySelector<HTMLElement>(`.row[data-pick="${CSS.escape(spot)}"]`);
}
/**
 * 放进一个文件夹、那个文件夹那一行这时没画着（一栏超过 300 行时只画看得见的几行，0.5.2 文件树 ⑤：拖一个文件夹到很深的文档上，落进的是它上面那一层）：
 * 照样能放，只是没有那一行可以铺淡蓝。按落点的 key 记一个不在页面上的元素，同一个落点是同一个（落点没变就不重算）
 */
const offPage = new Map<string, HTMLElement>();
const offPageSpot = (spot: string) => { let el = offPage.get(spot); if (!el) { el = document.createElement('div'); offPage.clear(); offPage.set(spot, el); } return el; };
/** 模型给的落点（DropAt）换成这里的 Target：页面上没有那一行时（放进去的除外，上面）不是落点。folder：落进的是另一个本地文件夹（3p） */
function folderAt(section: HTMLElement, at: DropAt | null, folder?: string): Target | null {
  const el = at && (spotElement(section, at.spot) ?? (at.pos === 'inside' ? offPageSpot(at.spot) : null));
  if (!at || !el) return null;
  return { type: 'folder', dir: at.dir, pos: at.pos, el, level: at.level, ...(at.ref !== undefined ? { ref: at.ref } : {}), ...(at.linePos ? { linePos: at.linePos } : {}), ...(at.under !== undefined ? { under: at.under } : {}), ...(folder ? { folder } : {}) };
}

/**
 * 挪到挨着的那一行前后其实就是原地（分页读着的层没有整层的顺序可比：看模型里它同一层、同一种的上一个和下一个；隔着没读到的行就当不是原地）
 */
function stays(column: string, key: string, anchor: Omit<OrderMove, 'move'>): boolean {
  const model = columnModel(column);
  const index = model.indexOf(key);
  if (index < 0 || anchor.at !== undefined) return false;
  const own = model.rowAt(index);
  const beside = (by: 1 | -1) => {
    for (let at = index + by; at >= 0 && at < model.size; at += by) {
      const row = model.rowAt(at);
      if (row.kind === 'hole' || row.depth < own.depth) return null;
      if (row.depth === own.depth && row.parent === own.parent) return row.kind === own.kind ? row.key : null;
    }
    return null;
  };
  return (anchor.before !== undefined && beside(1) === anchor.before) || (anchor.after !== undefined && beside(-1) === anchor.after);
}
/** 能在文档里「@」到的几种（服务器的 referable）；JSON、文本这些插不进去 */
const LINKED = new Set(['markdown', 'gallery-html', 'web-html']);
/** 还没有文件 id 的文档那一行 */
const isNamed = (own: FolderDrag) => !own.dir && own.doc === undefined;
/** 用拖着的这一行的文件 id 做 act：还没有的先按路径登记（登记不了时它自己说一句，不做） */
function known(own: FolderDrag, act: (own: FolderDrag) => void) {
  if (!isNamed(own)) { act(own); return; }
  void registerNamed(own.id, own.path, false).then(one => { if (one) act({ ...own, doc: one.id }); });
}
/** 文件夹 dir 里名字是 name 的那一个的路径 */
const pathIn = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
/** 落点挨着的那一行的 key（文档：doc:<文件 id>，还没有 id 的 file:<路径>，文件夹：dir:<路径>）和放的位置（folder/order 的锚点 move：before | after | at） */
function anchorOf(t: Extract<Target, { type: 'folder' }>, folders: boolean): Omit<OrderMove, 'move'> | null {
  if (t.pos === 'start' || t.pos === 'end') return { at: t.pos };
  if ((t.pos !== 'before' && t.pos !== 'after') || t.ref === undefined) return null;
  return { [t.pos]: folders ? `dir:${pathIn(t.dir, t.ref)}` : refKey(t.ref) };
}

/**
 * 本地文件夹的条目落下（阶段 P6，docs/folders.md「Dragging」）：落在它本来的文件夹里 = 只换顺序（0.5.2 文件树 ⑤ 起发锚点 move：挪这一行到挨着的那一行前后，
 * 那一层读全了的先在侧栏里照新顺序画）；落在别的文件夹 = 移动（落在两行之间的，连同那一层的新顺序；那一层分页读着的移好以后按锚点挪；放进文件夹那一行的不定位置）
 */
function dropFolderEntry(own: FolderDrag, t: Extract<Target, { type: 'folder' }>) {
  const from = parentOf(own.path);
  // 另一个本地文件夹（3p）：移过去，放进落下的那个文件夹（不定位置）
  const to = t.folder;
  const target = (one: FolderDrag) => (one.dir ? { dir: one.path } : { doc: one.doc });
  if (to && to !== own.id) { known(own, one => void moveFolderEntryAcross(own.id, target(one), to, t.dir)); return; }
  const name = own.path.slice(own.path.lastIndexOf('/') + 1);
  // 落在一页那一行的中间（S3）：成为它的子页面（服务器把它放进那一页的同名文件夹，没有就先建，排在最后）
  if (t.under !== undefined) {
    const page = keyKind(t.under) === 'file' ? { id: own.id, path: t.under.slice('file:'.length), dir: false } : { id: own.id, path: '', dir: false, doc: t.under };
    known(page, up => known(own, one => void moveFolderEntry(own.id, target(one), t.dir, undefined, up.doc)));
    return;
  }
  const key = own.dir ? name : docRef({ id: own.doc, path: own.path });
  const kind = own.dir ? 'folders' : 'docs';
  let place: { docs?: string[]; folders?: string[] } | undefined;
  if (t.pos !== 'inside') {
    const level = levelOrderOf(own.id, t.dir);
    if (level) {
      const now = own.dir ? level.folders : level.docs;
      const list = now.filter(each => each !== key);
      const at = t.pos === 'start' ? 0 : t.pos === 'end' ? list.length : Math.max(0, list.indexOf(t.ref!)) + (t.pos === 'after' && list.includes(t.ref!) ? 1 : 0);
      list.splice(at, 0, key);
      if (t.dir === from && list.join('\n') === now.join('\n')) return;
      // 那一层里还有没登记的文档时整层的顺序说不全，移动以后按锚点挪（排顺序会登记那一层的：服务器的 moveOrder）
      if (t.dir === from || list.every(each => own.dir || keyKind(each) === null)) place = { [kind]: list };
    }
  }
  const anchor = t.pos === 'inside' ? null : anchorOf(t, own.dir);
  if (t.dir === from) {
    const moving = own.dir ? `dir:${own.path}` : refKey(key);
    if (!anchor || Object.values(anchor).includes(moving) || (!place && stays(own.id, moving, anchor))) return;
    void orderFolderRows(own.id, t.dir, { move: [moving], ...anchor }, place);
    return;
  }
  known(own, one => void moveFolderEntry(own.id, target(one), t.dir, place, undefined, place ? undefined : anchor ?? undefined));
}

/** 按下的这一行在多选里选着（那一栏在多选里、它是选中的一项）：整批，和按下的那一行自己（落点照它的认法）；不是时 null，照旧只拖这一行 */
function manyOf(row: HTMLElement): { own: FolderDrag; many: ManyDrag } | null {
  const column = row.closest<HTMLElement>('.section[data-folder]')?.dataset.folder;
  const key = row.dataset.pick;
  const path = row.dataset.path;
  if (!column || !key || path === undefined || row.classList.contains('renaming')) return null;
  const state = selectionStore.get();
  if (!pickingIn(column, state) || !state.set.has(key)) return null;
  const rank = new Map(keysOf(column).map((each, at) => [each, at]));
  const keys = [...state.keys].sort((a, b) => (rank.get(a) ?? rank.size) - (rank.get(b) ?? rank.size));
  const pathOf = (each: string) => state.facts[each]?.path ?? each.slice(each.indexOf(':') + 1);
  const kindOf = (each: string) => state.facts[each]?.kind ?? keyKind(each); // 还没有文件 id 的文档 key 是 file:<路径>
  const kind = keyKind(key);
  return {
    own: { id: column, path, dir: kind === 'dir', ...(kind === 'doc' ? { doc: key.slice(4) } : {}) },
    many: {
      count: keys.length,
      paths: new Set(keys.map(pathOf)),
      dirs: keys.filter(each => keyKind(each) === 'dir').map(pathOf),
      kids: keys.map(each => state.facts[each]?.kids).filter((dir): dir is string => Boolean(dir)),
      parents: new Set(keys.map(each => parentOf(pathOf(each)))),
      docs: keys.filter(each => kindOf(each) === 'doc').map(each => (keyKind(each) === 'doc' ? each.slice(4) : each)),
      loose: keys.every(each => kindOf(each) === 'file'),
      rows: [],
    },
  };
}

// 拖着的是不是都已经在文件夹 dir 里（allIn）、路径 path 的那一行是不是拖着的（heldIn，模型的 resolveDrop 用）：src/shared/tree-rows.mjs

/** 整批的影子：选择条的勾选图标和「N 项」（样子和拖一行的一样）；只有一项时照旧是那一行的图标和名字 */
function manyGhost(ghost: HTMLElement, many: ManyDrag) {
  if (many.count < 2) return;
  const icon = document.createElement('span');
  icon.className = 'pg-icon';
  icon.innerHTML = `<span class="ic">${ICONS.tTodo}</span>`;
  const title = document.createElement('span');
  title.className = 't';
  title.textContent = t('{0} 项', many.count);
  ghost.replaceChildren(icon, title);
  ghost.classList.add('many');
}

/**
 * 整批落在文件夹 t.dir 的两行之间（或一层的最前、最后）：挪到落下的地方（folder/order 的锚点 move，0.5.2 文件树 ⑤），交给 movePicks（移完再挪）或直接发（只排顺序）。
 * 落点挨着的那一行是哪一种就挪哪一种（按下的是文档：选中的文档挪到挨着的那一篇前后；是文件夹：文件夹挨着文件夹），最前、最后两种一起挪；另一种照原来的顺序
 */
function manyOrder(own: FolderDrag, many: ManyDrag, t: Extract<Target, { type: 'folder' }>): BatchPlace['order'] | null {
  const anchor = t.pos === 'inside' ? null : anchorOf(t, own.dir);
  if (!anchor) return null;
  const edge = anchor.at !== undefined;
  return (here): OrderMove | null => {
    const docs = many.docs.map(refKey).filter(key => here.has(key));
    const dirs = many.dirs.filter(dir => here.has(`dir:${dir}`)).map(dir => `dir:${pathIn(t.dir, nameOf(dir))}`);
    const move = edge ? [...dirs, ...docs] : own.dir ? dirs : docs;
    const ref = anchor.before ?? anchor.after;
    return move.length && (ref === undefined || !move.includes(ref)) ? { move, ...anchor } : null;
  };
}

/**
 * 整批落回它们所在的那一层两行之间（只排顺序）时，那一层读全了（没分页）先在侧栏里照新顺序画（和原来一样，不等服务器）：那一层的新顺序（全部文档 id、子文件夹名字），
 * 没变时 null（什么都不发）。那一层分页读着时也是 null：只发锚点 move
 */
function manyLists(own: FolderDrag, many: ManyDrag, t: Extract<Target, { type: 'folder' }>) {
  if (t.pos === 'inside') return null;
  const level = levelOrderOf(own.id, t.dir);
  if (!level) return null;
  const pos = t.pos;
  const edge = pos === 'start' || pos === 'end';
  const docsNow = level.docs;
  const foldersNow = level.folders;
  const docsStay = many.docs.filter(id => docsNow.includes(id));
  const foldersStay = many.dirs.filter(dir => parentOf(dir) === t.dir).map(nameOf);
  return (here: ReadonlySet<string>) => {
    const lists: { docs?: string[]; folders?: string[] } = {};
    if (edge || !own.dir) {
      const docs = placeKeys(docsNow, docsStay, many.docs.filter(ref => here.has(refKey(ref))), pos, edge ? undefined : t.ref);
      if (docs.join('\n') !== docsNow.join('\n')) lists.docs = docs;
    }
    if (edge || own.dir) {
      const folders = placeKeys(foldersNow, foldersStay, many.dirs.filter(dir => here.has(`dir:${dir}`)).map(nameOf), pos, edge ? undefined : t.ref);
      if (folders.join('\n') !== foldersNow.join('\n')) lists.folders = folders;
    }
    return lists.docs || lists.folders ? lists : null;
  };
}

/**
 * 整批落在本地文件夹里（规则见文件开头）：另一栏 = 跨栏（movePicks：断链问一次，不能撤销）；都已经在那一层、落在两行之间 = 只排顺序；
 * 别的 = 移进去（movePicks：链接问一次，10 分钟能撤销），落在两行之间的连同那一层的新顺序。放下时再读一次选择（拖着的时候剪掉了的不算）
 */
function dropMany(own: FolderDrag, many: ManyDrag, t: Extract<Target, { type: 'folder' }>) {
  const set = pickedSet();
  if (!set || set.column !== own.id) return;
  if (t.folder && t.folder !== own.id) { void movePicks(set, { column: t.folder, dir: t.dir }); return; }
  const order = manyOrder(own, many, t);
  if (allIn(many, t.dir)) {
    const all = new Set([...many.docs.map(refKey), ...many.dirs.map(dir => `dir:${dir}`)]);
    const local = manyLists(own, many, t)?.(all) ?? null;
    // 那一层读全了、顺序没变：什么都不发（和原来一样）
    if (levelOrderOf(own.id, t.dir) && !local) return;
    const body = order?.(all);
    if (body) void orderFolderRows(own.id, t.dir, body, local ?? undefined);
    return;
  }
  void movePicks(set, { column: own.id, dir: t.dir, ...(order ? { order } : {}) });
}

export function useTreeDnd(scrollRef: RefObject<HTMLDivElement | null>, lineRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const scroller = scrollRef.current!;
    let drag: DragState | null = null;
    let suppressClick = false;

    const line = () => lineRef.current!;
    const clearUI = () => {
      scroller.querySelectorAll('.drop-inside').forEach(e => e.classList.remove('drop-inside'));
      line().classList.remove('show');
    };
    const columnSections = () => [...scroller.querySelectorAll<HTMLElement>('.section[data-column]')];
    // 画出来的一栏在目录的栏里排第几：目录里还有不画的栏（移除了的、工作区不在了的），落点按目录的位置算，不按画出来的第几栏
    const groupIndex = (section: HTMLElement) => workspaceStore.get().meta.groups.findIndex(group => group.id === section.dataset.column);

    // 拖一栏的标题：落在哪一栏的上半 / 下半（收藏里 = 第一栏之前）；index 是目录里的位置（moveColumn）
    function columnTarget(el: Element, y: number): Target | null {
      const sections = columnSections();
      if (!sections.length) return null;
      const over = el.closest<HTMLElement>('.section[data-column]');
      if (!over) {
        if (el.closest('.section[data-section="fav"]')) return { type: 'column', index: groupIndex(sections[0]), el: sections[0], level: 0, linePos: 'before' };
        const last = sections[sections.length - 1];
        return y >= last.getBoundingClientRect().bottom ? { type: 'column', index: groupIndex(last) + 1, el: last, level: 0, linePos: 'after' } : null;
      }
      const at = groupIndex(over);
      if (at < 0) return null;
      const r = over.getBoundingClientRect();
      return y < r.top + r.height / 2 ? { type: 'column', index: at, el: over, level: 0, linePos: 'before' } : { type: 'column', index: at + 1, el: over, level: 0, linePos: 'after' };
    }

    // 本地文件夹的条目落在哪（只在它自己那一栏里；规则见文件开头）：指针下的是哪一行（页面上的行元素和它的 key）、在那一行的什么高度，
    // 落进哪个文件夹、排在谁前后、能不能放，由这一栏的行模型答（state/treeModel.ts，src/shared/tree-rows.mjs resolveDrop）
    function folderTarget(el: Element, y: number): Target | null {
      const own = drag!.folder!;
      const section = el.closest<HTMLElement>('.section[data-folder]');
      if (!section?.dataset.folder) return null;
      if (section.dataset.folder !== own.id) return otherFolderTarget(section, el);
      const model = columnModel(own.id);
      // 拖的是一页：它的同名文件夹（子页面跟着它走）和里面的也不是落点；拖着整批（batch-drag）：选中的行、选中的文件夹里面的都不是落点
      const from: DragFrom = { key: drag!.srcRow.dataset.pick, path: own.path, dir: own.dir, ...(own.kids ? { kids: own.kids } : {}), ...(drag!.many ? { many: drag!.many } : {}) };
      const row = el.closest<HTMLElement>('.row[data-pick]');
      if (row?.dataset.pick) {
        const r = row.getBoundingClientRect();
        return folderAt(section, model.resolveDrop(row.dataset.pick, (y - r.top) / r.height, from));
      }
      if (el.closest('.sec-head')) return folderAt(section, model.resolveDrop(HEAD, 0, from));
      // 这一栏最后一行下面：文档 = 根目录那一层的最后；文件夹 = 放进根目录
      const tree = section.querySelector<HTMLElement>(':scope > .tree');
      // 栏底的「其他文件 / 隐藏文件」（ScopeToggle）也算最后一行下面的空白
      if (tree && (y >= tree.getBoundingClientRect().bottom || el.closest('.sb-extras'))) return folderAt(section, model.resolveDrop(END, 1, from));
      return null;
    }

    // 落进另一个本地文件夹的栏（3p）：落点总是「放进」一个文件夹（不定位置）：文件夹那一行 = 它，文档那一行和两行之间 = 那一行所在的文件夹
    // （有子页面的一页：它的同名文件夹；跨栏的移动不新建文件夹），标题和最后一行下面 = 根目录（模型的 resolveAcross）
    function otherFolderTarget(section: HTMLElement, el: Element): Target | null {
      const folder = section.dataset.folder!;
      const row = el.closest<HTMLElement>('.row[data-pick]');
      return folderAt(section, columnModel(folder).resolveAcross(row?.dataset.pick ?? null), folder);
    }

    // 拖着本地文件夹的条目时影子上的徽标（照用户确认的合集设计稿：「移动文件」；只排顺序时没有徽标，tree-place）。影子下面不带字（第 86 条）
    function badgeFor(target: Target | null) {
      const d = drag!;
      if (!d.badge) return;
      if (d.many) { manyBadge(d, target); return; }
      d.ghost?.classList.toggle('is-no', target?.type === 'no');
      // 合集（3b，照设计稿第 9、11、12 张）：「加入合集」（从文件夹拖进来，淡蓝；用户 2026-12-17 第 38 条把原来的「添加引用」改了名）、「不能放进文件夹」（淡红）；
      // 合集里面拖（原来灰的「调整位置」）不出徽标，只有插入线（同一条）。
      // 影子下面不再有说明的卡片（用户 2026-12-13：在合集里面拖动的时候，底下不需要出现什么提示词卡片，弄得都看不到蓝色线了；2026-12-18 第 86 条：
      // 哪里都不带），拖到文件夹上不能放时徽标就是「不能放进文件夹」
      if (target?.type === 'coll' || target?.type === 'collOrder' || target?.type === 'no') {
        const reorder = target.type !== 'no' && d.kind === 'coll';
        d.badge.hidden = reorder;
        if (!reorder) {
          const [kind, icon, label] = target.type === 'no' ? ['no', ICONS.forbid, t('不能放进文件夹')] : ['add', ICONS.plus, t('加入合集')];
          d.badge.className = `drag-badge ${kind}`;
          d.badge.innerHTML = `${icon}<span>${label}</span>`;
        }
        return;
      }
      if (!d.folder) { d.badge.hidden = true; return; }
      const move = target?.type === 'folder' && (Boolean(target.folder && target.folder !== d.folder.id) || target.dir !== parentOf(d.folder.path));
      d.badge.hidden = !move; // 只排顺序（落回它这一层的两行之间）：没有徽标，插入线说放在哪
      if (move) {
        d.badge.className = 'drag-badge move';
        d.badge.innerHTML = `${ICONS.moveTo}<span>${t('移动文件')}</span>`;
      }
    }

    // 拖着整批时的徽标（batch-drag）：和拖一行的一样，「移动文件」，都在这一层、落回它的两行之间（只排顺序）时没有徽标；
    // 全是没登记的文件拖到别的栏上：「不能移到这里」（淡红）。影子下面不带字（第 86 条）
    function manyBadge(d: DragState, target: Target | null) {
      const badge = d.badge!, own = d.folder!;
      d.ghost?.classList.toggle('is-no', target?.type === 'no');
      if (target?.type === 'no') {
        badge.hidden = false;
        badge.className = 'drag-badge no';
        badge.innerHTML = `${ICONS.forbid}<span>${t('不能移到这里')}</span>`;
        return;
      }
      if (target?.type !== 'folder') { badge.hidden = true; return; }
      const across = Boolean(target.folder && target.folder !== own.id);
      const move = across || !allIn(d.many!, target.dir);
      badge.hidden = !move;
      if (!move) return;
      badge.className = 'drag-badge move';
      badge.innerHTML = `${ICONS.moveTo}<span>${t('移动文件')}</span>`;
    }

    // 合集区里的落点（3b，docs/folders.md「Collections」）：顶层的合集那一行 = 放到它顶层的最后（展开着的下半 = 顶层的第一个）；
    // 子合集那一行的上 / 下 25% = 插到它前 / 后（展开着的下沿 = 它里面的第一个），中间 = 放进它（最后）；文档那一行的上 / 下 25% = 插到它前 / 后
    // （展开着的下沿 = 它下面的第一个），中间 = 放到它下面。合集里的一项只在它自己的合集里（顶层的那一个，连同里面的子合集），不能拖进自己下面；
    // 子合集拖到顶层的合集那一行的上 25%（收着的下 25%）= 拿出来，成为顶层的合集，放在它前 / 后（collOrder）
    const topNodeOf = (e: Element) => e.closest('.section[data-section="collections"] > .tree > .node');
    function collTarget(el: Element, y: number): Target | null {
      const d = drag!;
      const section = el.closest<HTMLElement>('.section[data-section="collections"]');
      if (!section) return null;
      const own = d.coll;
      const row = el.closest<HTMLElement>('.row[data-scope="coll"]');
      if (!row?.dataset.coll) return null;
      const r = row.getBoundingClientRect(), ratio = (y - r.top) / r.height, depth = Number(row.dataset.depth);
      const open = row.getAttribute('aria-expanded') === 'true';
      const collection = row.dataset.kind === 'coll' && !row.dataset.parent;
      if (own?.sub && collection && (ratio < 0.25 || (ratio > 0.75 && !open))) {
        const nodes = [...section.querySelectorAll<HTMLElement>(':scope > .tree > .node')];
        const at = nodes.indexOf(row.parentElement as HTMLElement);
        if (at >= 0) return { type: 'collOrder', index: ratio < 0.25 ? at : at + 1, el: row.parentElement!, level: 0, linePos: ratio < 0.25 ? 'before' : 'after' };
      }
      if (own && topNodeOf(row) !== topNodeOf(d.srcRow)) return null;
      if (row === d.srcRow || (own && d.srcRow.parentElement!.contains(row))) return null;
      const id = row.dataset.coll;
      if (collection) {
        if (open && ratio > 0.5) return { type: 'coll', collection: id, ref: null, pos: 'start', el: row, level: 1, linePos: 'after' };
        return { type: 'coll', collection: id, ref: null, pos: 'end', el: row, level: 0 };
      }
      if (row.dataset.kind === 'coll') {
        const parent = row.dataset.parent!;
        if (ratio < 0.25) return { type: 'coll', collection: parent, ref: id, pos: 'before', el: row, level: depth };
        if (ratio > 0.75) return open ? { type: 'coll', collection: id, ref: null, pos: 'start', el: row, level: depth + 1, linePos: 'after' } : { type: 'coll', collection: parent, ref: id, pos: 'after', el: row, level: depth };
        return { type: 'coll', collection: id, ref: null, pos: 'end', el: row, level: depth };
      }
      const ref = row.dataset.item!;
      const pos = ratio < 0.25 ? 'before' : ratio > 0.75 ? 'after' : 'inside';
      if (pos === 'after' && open) return { type: 'coll', collection: id, ref, pos: 'inside-start', el: row, level: depth + 1, linePos: 'after' };
      return { type: 'coll', collection: id, ref, pos, el: row, level: depth };
    }

    // 拖合集那一行：落在别的合集（或子合集）那一行的中间（25%–75%）= 放进去，成为它的子合集；落在一个合集（连同它展开的各项）的上半 / 下半 = 放到它前 / 后；
    // 合集区的标题 = 第一个
    function collOrderTarget(el: Element, y: number): Target | null {
      const d = drag!;
      const section = el.closest<HTMLElement>('.section[data-section="collections"]');
      if (!section) return null;
      const into = el.closest<HTMLElement>('.row[data-scope="coll"][data-kind="coll"]');
      if (into?.dataset.coll && into !== d.srcRow && !d.srcRow.parentElement!.contains(into)) {
        const r = into.getBoundingClientRect(), ratio = (y - r.top) / r.height;
        if (ratio >= 0.25 && ratio <= 0.75) return { type: 'collNest', to: into.dataset.coll, el: into, level: 0 };
      }
      const nodes = [...section.querySelectorAll<HTMLElement>(':scope > .tree > .node')];
      const mine = nodes.indexOf(d.srcRow.parentElement as HTMLElement);
      let node = nodes.find(each => each.contains(el));
      let pos: 'before' | 'after';
      if (node) { const r = node.getBoundingClientRect(); pos = y < r.top + r.height / 2 ? 'before' : 'after'; }
      else if (el.closest('.sec-head')) { node = nodes[0]; pos = 'before'; }
      else return null;
      const at = node ? nodes.indexOf(node) : -1;
      if (at < 0 || mine < 0 || at === mine) return null;
      const index = pos === 'before' ? (at > mine ? at - 1 : at) : (at > mine ? at : at + 1);
      if (index === mine) return null;
      return { type: 'collOrder', index, el: node!, level: 0, linePos: pos };
    }

    // 文件夹里的文档拖进收藏（3f，docs/folders.md「Favorites」），或收藏里的一篇换位置：落在收藏里一篇的上半 / 下半 = 收藏到它前 / 后，
    // 收藏的标题 = 第一个，最后一篇下面 = 最后；已经收藏了的就是换到那里（placeFavorite）
    function favTarget(el: Element, y: number): Target | null {
      const section = el.closest<HTMLElement>('.section[data-section="fav"]');
      if (!section) return null;
      if (el.closest('.sec-head')) return { type: 'fav', ref: null, pos: 'before', el: section.querySelector(':scope > .sec-head')!, linePos: 'after', level: 0 };
      const nodes = [...section.querySelectorAll<HTMLElement>(':scope > .tree > .node')];
      const node = nodes.find(each => each.contains(el));
      const row = (node ?? nodes.at(-1))?.querySelector<HTMLElement>(':scope > .row');
      if (!row?.dataset.id || row.dataset.id === drag!.id) return null;
      const r = (node ?? row).getBoundingClientRect();
      return { type: 'fav', ref: row.dataset.id, pos: node && y < r.top + r.height / 2 ? 'before' : 'after', el: row, level: 0 };
    }

    // 拖着整批（batch-drag）：只落在本地文件夹的栏里（收藏、合集不收整批）；全是没登记的文件时别的栏不是落点（说为什么）；
    // 只有没登记的文件、落回它们所在的那一层两行之间：没有顺序可排（顺序只排文档和文件夹），不是落点
    function manyTarget(el: Element, y: number): Target | null {
      const d = drag!;
      const section = el.closest<HTMLElement>('.section[data-folder]');
      if (!section?.dataset.folder) return null;
      if (section.dataset.folder !== d.folder!.id && d.many!.loose) return { type: 'no', el: section, level: 0 };
      const target = folderTarget(el, y);
      if (target?.type === 'folder' && !target.folder && target.pos !== 'inside' && !d.many!.docs.length && !d.many!.dirs.length && allIn(d.many!, target.dir)) return null;
      return target;
    }

    function resolveTarget(el: Element, y: number): Target | null {
      const d = drag!;
      if (d.many) return manyTarget(el, y);
      if (d.kind === 'column') return columnTarget(el, y);
      if (d.kind === 'fav') return favTarget(el, y);
      // 文件夹里的文档拖进收藏（3f）：收藏它；文件夹不能收藏
      if (d.kind === 'folder' && el.closest('.section[data-section="fav"]')) return d.folder?.dir ? null : favTarget(el, y);
      // 文件夹里的文档拖进合集区（3b）：加入合集（原来叫添加引用）；文件夹拖不进合集（合集不收整个文件夹）
      if (d.kind === 'folder') return el.closest('.section[data-section="collections"]') ? (d.folder?.dir ? null : collTarget(el, y)) : folderTarget(el, y);
      // 合集里的一项：只在它自己的合集里调整位置；拖到文件夹的栏上是不能放（第一版不从合集直接拖进真实的文件夹）
      if (d.kind === 'coll') return el.closest('.section[data-folder]') ? { type: 'no', el: el.closest('.section[data-folder]')!, level: 0 } : collTarget(el, y);
      if (d.kind === 'collection') return collOrderTarget(el, y);
      if (d.kind === 'extension') {
        const section = el.closest<HTMLElement>('.section[data-extension]');
        if (!section || section.dataset.extension !== d.extension!.id) return null;
        // A root and its expanded subtree move as one. Never offer an "inside" or cross-column target.
        const nodes = [...section.querySelectorAll<HTMLElement>(':scope > .tree > .node')];
        let node = nodes.find(node => node.contains(el));
        let pos: 'before' | 'after';
        if (node) {
          const row = node.querySelector<HTMLElement>(':scope > .row')!;
          const box = row.getBoundingClientRect();
          pos = y < box.top + box.height / 2 ? 'before' : 'after';
        } else if (el.closest('.sec-head')) { node = nodes[0]; pos = 'before'; }
        else if (nodes.length && y >= nodes[nodes.length - 1].getBoundingClientRect().bottom) { node = nodes[nodes.length - 1]; pos = 'after'; }
        else return null;
        const row = node?.querySelector<HTMLElement>(':scope > .row');
        if (!row || row.dataset.id === d.id) return null;
        const ref = row.dataset.id!.slice(row.dataset.id!.indexOf('/') + 1);
        return { type: 'extension', ref, pos, el: node!, level: 0, linePos: pos };
      }
      return null;
    }

    function setTarget(t: Target | null) {
      const d = drag!;
      const prev = d.target;
      if (prev && t && prev.el === t.el && prev.type === t.type && ('pos' in prev ? prev.pos : '') === ('pos' in t ? t.pos : '') && prev.linePos === t.linePos) return;
      d.target = t;
      clearUI();
      clearTimeout(d.expandTimer);
      badgeFor(t);
      if (!t) return;
      if (t.type === 'folder' && t.pos === 'inside') {
        t.el.classList.add('drop-inside');
        // 收着的文件夹、收着的有子页面的一页（S3，has-kids）：停 700ms 自动展开，落点重新算（之后可以落在它里面的两行之间）
        if (t.el.classList.contains('has-kids') && t.el.getAttribute('aria-expanded') !== 'true') {
          d.expandTimer = window.setTimeout(() => {
            setExpandedKey(folderKey(t.folder ?? d.folder!.id, t.dir), true);
            if (drag) { drag.target = null; setTimeout(() => drag && computeDrop(drag.lastX, drag.lastY), 120); }
          }, 700);
        }
        return;
      }
      if (t.type === 'no') return;
      if (t.type === 'collNest') { t.el.classList.add('drop-inside'); return; }
      // 放到合集里一项的下面、合集的最后：那一行淡蓝；收着的停 700ms 自动展开，落点重新算
      if (t.type === 'coll' && (t.pos === 'inside' || t.pos === 'end')) {
        t.el.classList.add('drop-inside');
        if (t.el.getAttribute('aria-expanded') === 'false') {
          d.expandTimer = window.setTimeout(() => {
            setExpandedKey(collectionKey(t.collection, t.ref ?? undefined), true);
            if (drag) { drag.target = null; setTimeout(() => drag && computeDrop(drag.lastX, drag.lastY), 120); }
          }, 700);
        }
        return;
      }
      const lp = t.linePos ?? ('pos' in t ? (t.pos === 'before' ? 'before' : 'after') : 'after');
      const sr = scroller.getBoundingClientRect(), r = t.el.getBoundingClientRect();
      const top = (lp === 'before' ? r.top : r.bottom) - sr.top + scroller.scrollTop;
      const left = r.left - sr.left + 16 + t.level * 8; // 行的左内边距 16px（父级的展开箭头就在这段里：sidebar.css .row-chevron），每深一级 8px
      const l = line();
      l.style.top = `${top - 1.5}px`;
      l.style.left = `${left}px`;
      l.style.width = `${Math.max(24, r.right - sr.left - left)}px`;
      l.classList.add('show');
    }

    function computeDrop(x: number, y: number) {
      const el = document.elementFromPoint(x, y);
      if (!el || !scroller.contains(el)) return setTarget(null);
      const t = resolveTarget(el, y);
      // 条目之间 1px 的缝隙（一栏里的行、合集和扩展的下一层，都在这一节的 .tree 里）：保持上一个目标，避免闪烁
      if (!t && drag!.kind !== 'extension' && !el.closest('.row, .sec-head') && el.closest('.tree')) return;
      setTarget(t);
    }

    // 指针在 (x, y) 时的落点（state/dropZones.ts），和要不要问页面（frame：插入的那一栏的框）。页面上一次说那里插不进（refused）时，
    // 那一栏当成不能插的：落点是它的两半（分屏的热区），框照旧给出来，页面接着跟着指针问，说插得进了又回到插入
    function zoneHere(x: number, y: number): { zone: DropZone | null; frame: HTMLIFrameElement | null; pane: PaneId | null } {
      const d = drag!;
      const takes = (pane: PaneId) => takesPages(paneState(pane));
      const zone = d.open || d.page ? zoneAt(x, y, d.open ?? null, Boolean(d.page), takes) : null;
      if (zone?.kind !== 'insert') return { zone, frame: null, pane: null };
      const frame = paneFrame(zone.pane);
      if (!frame) return { zone: null, frame: null, pane: null };
      if (!(d.into?.frame === frame && d.into.refused)) return { zone, frame, pane: zone.pane };
      return { zone: zoneAt(x, y, d.open ?? null, false, pane => pane !== zone.pane && takes(pane)), frame, pane: zone.pane };
    }

    // 指针在报告区的一个落点上：侧栏的落点和线收起。插入的那一块：告诉页面指针在哪，页面一次只问一个，
    // 还没回答时来的位置只留最新的，回答了再发；分屏、新标签的那几块：同一次移动里画好蓝框（./splitDrop.ts），页面收起插入线。
    // 出了侧栏：浮出来的侧栏（侧栏收起时）不再撑着，照指针离开它时那样收回去，不盖住报告区左边的热区；回到侧栏上再撑住。
    // 返回是否在一个落点上（影子挪到指针右下方）
    function overMain(x: number, y: number): boolean {
      const d = drag!;
      const { zone, frame, pane } = zoneHere(x, y);
      d.zone = zone;
      showZone(zone);
      // 能开、能插的一页出了侧栏：浮出的侧栏放开（离开它 300ms 后收回，state/sidebar.ts scheduleHide）；回到侧栏上再撑住
      const inSidebar = Boolean(document.getElementById('sidebar')?.contains(document.elementFromPoint(x, y)));
      if (inSidebar && !d.release) d.release = holdPeek();
      else if (!inSidebar && d.release && (d.open || d.page)) {
        d.release();
        d.release = undefined;
      }
      if (!zone && !frame) {
        leaveFrame();
        return false;
      }
      if (d.target) setTarget(null);
      if (!frame || !pane) {
        leaveFrame();
        return true;
      }
      // 换了一栏（或那一栏换了页面）：先跟原来那一页说 leave，再绑定指针下面这一栏的页面
      if (d.into && (d.into.frame !== frame || !d.into.here.alive())) leaveFrame();
      d.into ??= { frame, here: bindPane(pane), page: d.page!, busy: false, next: null, refused: false };
      sendOver(d.into, inFrame(frame, x, y));
      return true;
    }
    function sendOver(into: Insert, at: { x: number; y: number }) {
      if (into.busy) { into.next = at; return; }
      into.busy = true;
      void into.here.command('drop-page', { phase: 'over', page: into.page, ...at }, 3000).then(reply => {
        into.busy = false;
        const takes = reply.ok && Boolean(reply.takes);
        // 松开会插进去时指针是带加号的箭头；插不进去的地方还是抓手
        document.body.classList.toggle('drag-into', drag?.into === into && takes);
        // 插得进、插不进变了：落点跟着换（插入线和两半的蓝框），不等下一次移动
        if (into.refused !== !takes) {
          into.refused = !takes;
          if (drag?.into === into && drag.started) {
            drag.zone = zoneHere(drag.lastX, drag.lastY).zone;
            showZone(drag.zone);
          }
        }
        const next = into.next;
        into.next = null;
        if (next && drag?.into === into) sendOver(into, next);
      });
    }
    // 离开文档（回到侧栏、到了别处、取消）：页面收起插入线
    function leaveFrame() {
      const d = drag;
      if (!d?.into) return;
      const { here } = d.into;
      d.into = undefined;
      document.body.classList.remove('drag-into');
      void here.command('drop-page', { phase: 'leave' }, 3000);
    }

    function autoScroll() {
      if (!drag?.started) return;
      const r = scroller.getBoundingClientRect(), x = drag.lastX, y = drag.lastY, edge = 40;
      // 指针在窗口外（拖出窗口、交给系统以后）不滚：从窗口上边、下边出去时侧栏不会一直滚到头
      if (x >= r.left && x <= r.right && !drag.leaving) {
        let dy = 0;
        if (y < r.top + edge) dy = -Math.ceil((r.top + edge - y) / 4);
        else if (y > r.bottom - edge) dy = Math.ceil((y - (r.bottom - edge)) / 4);
        if (dy) { scroller.scrollTop += clamp(dy, -18, 18); computeDrop(x, y); }
      }
      drag.raf = requestAnimationFrame(autoScroll);
    }

    // ---- 拖出窗口（./dragOut.ts；规则见文件开头） ----

    /** 这次拖动带得出去的东西：文件夹那一栏的一行或多选的整批、「全部文件」里不列的一行、收藏和合集里的一篇；别的 null */
    function outSourceOf(d: DragState): OutSource | null {
      if (d.many && d.folder) return { kind: 'many', folder: d.folder.id, paths: d.many.paths };
      if (d.kind === 'folder' && d.folder) return { kind: 'row', folder: d.folder.id, path: d.folder.path };
      if (d.kind === 'entry' && d.entry) return { kind: 'row', folder: d.entry.id, path: d.entry.path };
      const entry = d.kind === 'fav' || d.kind === 'coll' ? openableEntry(d) : null;
      return entry ? { kind: 'entry', entry } : null;
    }

    /** 请外壳核对（拖起来时；核对过期了出窗口时再一次）。回来时指针已经在窗口外、还按着键，就交出去 */
    function prepareOut(d: DragState) {
      const out = d.out!;
      const check: OutState['check'] = { at: performance.now(), answer: undefined };
      out.check = check;
      void out.shell.prepare(d.outPaths!).then(answer => {
        if (out.check !== check) return;
        check.answer = answer ?? null;
        if (drag === d && d.leaving && !out.handed && !out.spent && ((d.buttons ?? 1) & 1) && preparedOk(answer)) handOff(d);
      });
    }

    /** 收起落点：侧栏的插入线、淡蓝，报告区的蓝框，页面里的插入线 */
    function dropNowhere(d: DragState) {
      setTarget(null);
      showZone(null);
      d.zone = null;
      leaveFrame();
    }

    /** 影子淡着，贴在窗口里离指针最近的地方（指针在窗口外，跟着它就看不见了） */
    function fadeGhost(d: DragState) {
      const ghost = d.ghost;
      if (!ghost) return;
      ghost.hidden = false;
      ghost.setAttribute('data-leaving', '');
      const r = ghost.getBoundingClientRect();
      const x = clamp(d.lastX - d.offX!, 0, Math.max(0, window.innerWidth - r.width));
      const y = clamp(d.lastY - d.offY!, 0, Math.max(0, window.innerHeight - r.height));
      ghost.style.transform = `translate(${x}px, ${y}px)`;
    }

    /** 指针出了窗口：落点收起；桌面版核对过了就交给系统（还没回来就等，过期了再核对），不然影子淡着 */
    function leaveWindow(d: DragState) {
      if (!d.leaving) {
        d.leaving = true;
        dropNowhere(d);
      }
      const out = d.out;
      if (out && !out.handed && !out.spent && ((d.buttons ?? 1) & 1) && preparedOk(out.check.answer)) {
        if (performance.now() - out.check.at < CHECK_KEPT) { handOff(d); return; }
        prepareOut(d);
      }
      fadeGhost(d);
    }

    /** 交给系统：影子收起、落点收起，这次拖动挂起（拖着的行淡着、body.dragging 留着）；认回来的文件的监听从这里挂到确定结束 */
    function handOff(d: DragState) {
      const out = d.out!;
      const answer = out.check.answer as { id: string; paths: string[] };
      const handed: Handed = { since: performance.now(), paths: answer.paths, stopOwn: () => {} };
      out.handed = handed;
      handed.stopOwn = listenOwn({
        paths: answer.paths, platform: out.shell.platform, pathOf: file => out.shell.pathOf(file),
        alive: () => drag === d,
        over: (x, y) => systemOver(d, x, y),
        leave: () => { d.leaving = true; dropNowhere(d); },
        drop: (x, y) => systemDrop(d, x, y),
        foreign: () => endHeld(d, handed),
      });
      d.leaving = true;
      if (d.ghost) d.ghost.hidden = true;
      dropNowhere(d);
      void out.shell.start(answer.id).then(reply => {
        handed.answer = reply ?? null;
        if (!reply || reply.refused || (!reply.ended && !reply.started)) {
          // 系统的拖动没开始：当没交出去（这次不再交），影子淡着回来；交出去以后已经松了键的，这次拖动到此为止
          clearTimeout(handed.timer);
          handed.stopOwn();
          if (out.handed === handed) out.handed = undefined;
          out.spent = true;
          if (drag !== d || handed.fallback) return;
          if (handed.up) { finish(false); return; }
          if (d.leaving) fadeGhost(d);
          else if (d.ghost) d.ghost.hidden = false;
          return;
        }
        // Windows：拖动已经结束，再等一会儿页面的 drop；macOS：系统不说什么时候结束，等下一次不按键的移动，最多 60 秒
        clearTimeout(handed.timer);
        handed.timer = window.setTimeout(() => endHeld(d, handed), reply.ended ? HOLD_AFTER_END : HOLD_MOST);
      });
    }

    /** 交出去的那次确定结束了：拆掉监听；还挂着（没转成窗口里拖）的拖动结束（什么都不做） */
    function endHeld(d: DragState, handed: Handed) {
      clearTimeout(handed.timer);
      handed.stopOwn();
      if (d.out?.handed === handed) { d.out.handed = undefined; d.out.spent = true; }
      if (!handed.fallback && drag === d) finish(false);
    }

    /** 系统的拖动在这个窗口上（自己交出去的文件拖回来了）：和指针在这一点一样算落点；返回有没有落点 */
    function systemOver(d: DragState, x: number, y: number) {
      d.lastX = x;
      d.lastY = y;
      d.leaving = false;
      // 侧栏收着：拖到左边缘那一条上浮出来（拖放时浏览器不发鼠标事件，.sb-edge 的 mouseenter 不会来；dragover 每 50ms 一次，等的时间不能比它长）
      const edge = document.getElementById('sbEdge')?.getBoundingClientRect();
      if (edge && edge.width > 0 && x >= edge.left && x < edge.right && y >= edge.top && y < edge.bottom && !sidebarStore.get().peek) {
        clearSuppressPeek(); // 拖着回来是有意的，点击收起后「等鼠标离开一次」的规矩不适用（和从系统拖文件进来一样，state/sidebar.ts filesOverSidebar）
        showPeek(0);
      }
      const into = overMain(x, y);
      if (!into) computeDrop(x, y);
      return into || Boolean(d.target && d.target.type !== 'no');
    }

    /** 拖回来在这个窗口里松开：照常提交（移动、插页面块、分屏打开），和用指针拖过去一样 */
    function systemDrop(d: DragState, x: number, y: number) {
      const handed = d.out?.handed;
      if (handed) {
        clearTimeout(handed.timer);
        handed.stopOwn();
        d.out!.handed = undefined;
        d.out!.spent = true;
      }
      systemOver(d, x, y);
      finish(true);
    }

    /** 在窗口外松开（没交出去的）：外壳没让拖出时说为什么；网页版这个页面里第一次时说怎么办 */
    function letGoOutside(d: DragState) {
      if (!d.outPaths) return;
      if (d.out) {
        const answer = d.out.check.answer;
        if (answer && 'refused' in answer && !d.out.spent) sayRefused(answer.refused, answer.name);
        return;
      }
      if (!isDesktop()) webHintOnce();
    }

    function start() {
      const d = drag!;
      const r = d.srcRow.getBoundingClientRect();
      d.started = true;
      d.offX = Math.min(d.sx - r.left, 60);
      d.offY = Math.min(d.sy - r.top, 30);
      const ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.style.maxWidth = `${Math.min(r.width, 260)}px`;
      const icon = d.kind === 'column' ? null : d.srcRow.querySelector('.pg-icon')?.cloneNode(true);
      if (icon) ghost.appendChild(icon);
      const t = document.createElement('span');
      t.className = 't';
      const ws = workspaceStore.get();
      t.textContent = d.kind === 'column' ? columnTitle(ws.meta.groups.find(group => group.id === d.id)) : d.srcRow.querySelector('.row-title')?.textContent ?? '';
      // 扩展名和树里一样淡（.row-ext，tree-place 检查）：名字和扩展名分开放
      const ext = d.kind === 'column' ? null : d.srcRow.querySelector('.row-title .row-ext');
      if (ext?.textContent && t.textContent.endsWith(ext.textContent)) {
        const tail = document.createElement('span');
        tail.className = 'row-ext';
        tail.textContent = ext.textContent;
        t.textContent = t.textContent.slice(0, -ext.textContent.length);
        t.appendChild(tail);
      }
      ghost.appendChild(t);
      if (d.many) manyGhost(ghost, d.many);
      // 本地文件夹的条目：徽标（落点定了才出现）；影子下面不带字（第 86 条）
      if (d.kind === 'folder' || d.kind === 'coll') {
        const badge = document.createElement('span');
        badge.className = 'drag-badge';
        badge.hidden = true;
        ghost.appendChild(badge);
        d.badge = badge;
      }
      document.body.appendChild(ghost);
      d.ghost = ghost;
      document.body.classList.add('dragging');
      d.srcRow.classList.add('drag-src');
      // 整批：选中的几行（和随选中的文件夹一起的）都淡下去
      if (d.many) {
        d.many.rows = [...document.querySelectorAll<HTMLElement>(`.section[data-folder="${CSS.escape(d.folder!.id)}"] .row.picked, .section[data-folder="${CSS.escape(d.folder!.id)}"] .row.covered`)];
        for (const row of d.many.rows) row.classList.add('drag-src');
      }
      // 拖着的那一行一直画着（一栏超过 300 行时只画看得见的几行，滚远了也不拿掉：features/sidebar/columnWindow.ts）
      if (d.folder && d.srcRow.dataset.pick) dragSourceStore.set({ column: d.folder.id, key: d.srcRow.dataset.pick });
      d.release = holdPeek();
      d.page = linkablePage(d);
      if (d.many) d.page = null; // 整批不插进文档（一次只插一页）
      d.open = openableEntry(d);
      // 能插进文档的一种、还没有文件 id（文件夹正在读）：页面按文件 id 认它，拖起来就登记，登记好了再算能不能插
      const own = d.folder;
      if (!d.many && own && isNamed(own) && LINKED.has(d.srcRow.dataset.format ?? '')) known(own, one => {
        if (drag !== d) return;
        d.folder = one;
        d.id = `~${one.id}/${one.doc}`;
        d.open = openableEntry(d);
        d.page = linkablePage(d);
      });
      d.raf = requestAnimationFrame(autoScroll);
      // 拖出窗口：带得出去的路径；桌面版先请外壳核对，开着它们的栏存一次（拖到别的程序的是磁盘上的文件）
      const source = outSourceOf(d);
      d.outPaths = source ? outPaths(source) : null;
      const shell = d.outPaths ? dragOutShell() : null;
      if (shell && d.outPaths) {
        d.out = { shell, check: { at: 0, answer: undefined } };
        prepareOut(d);
        saveShowing(d.outPaths, shell.platform);
      }
    }

    function finish(commit: boolean) {
      const d = drag!;
      drag = null;
      // 交出去的系统拖动可能还没结束（Windows 还没回答、后备以后才到）：认回来的文件的监听留到它回答（再 2 秒），最多 60 秒；那时拖回来的只认、什么都不做
      const handed = d.out?.handed;
      if (handed && handed.answer === undefined && handed.timer === undefined) handed.timer = window.setTimeout(() => handed.stopOwn(), HOLD_MOST);
      if (!d.started) return;
      cancelAnimationFrame(d.raf!);
      clearTimeout(d.expandTimer);
      d.ghost?.remove();
      document.body.classList.remove('dragging', 'drag-into');
      d.srcRow.classList.remove('drag-src');
      if (dragSourceStore.get()) dragSourceStore.set(null);
      for (const row of d.many?.rows ?? []) row.classList.remove('drag-src');
      clearUI();
      suppressClick = true;
      d.release?.();
      showZone(null);
      // 在分屏、新标签的落点上松开：在那里打开（./splitDrop.ts openAtZone）；取消：什么也不做。侧栏的目录不动。
      // 页面说插不进、落点换成两半的那一栏：页面收起它的线
      if (d.zone && d.zone.kind !== 'insert') {
        if (d.into) void d.into.here.command('drop-page', { phase: 'leave' }, 3000);
        const { zone, open, folder } = d;
        if (commit && open && folder && isNamed(folder)) known(folder, one => void openAtZone(zone, `~${one.id}/${one.doc}`));
        else if (commit && open) void openAtZone(zone, open);
        return;
      }
      // 在文档上松开：插入页面块（页面说插进去了，焦点给它，光标在页面块后面）；取消：页面收起插入线。侧栏的目录不动
      if (d.into) {
        const { frame, here, page } = d.into;
        if (!commit) void here.command('drop-page', { phase: 'leave' }, 3000);
        else void here.command('drop-page', { phase: 'drop', page, ...inFrame(frame, d.lastX, d.lastY) }).then(reply => {
          if (reply.ok && reply.placed && frame.isConnected) frame.focus({ preventScroll: true });
        });
        return;
      }
      const t = d.target;
      // 整批（batch-drag）：落在本地文件夹里交给 dropMany；落回原行只切换勾选
      if (commit && t && d.many) { if (t.type === 'folder' && d.folder) dropMany(d.folder, d.many, t); return; }
      if (commit && t) {
        if (t.type === 'folder' && d.folder) dropFolderEntry(d.folder, t);
        else if (t.type === 'coll') {
          const place = { ref: t.ref, pos: t.pos };
          if (d.coll) void moveInCollection(d.coll.collection, d.coll.item, place, t.collection);
          else if (d.folder && !d.folder.dir) {
            const name = d.srcRow.querySelector('.row-title')?.textContent ?? undefined;
            known(d.folder, one => void addToCollection(t.collection, one.doc!, place, name));
          }
        } else if (t.type === 'collOrder') void orderCollection(d.coll?.item ?? d.id, t.index);
        else if (t.type === 'collNest') void nestCollection(d.id, t.to);
        else if (t.type === 'no') return;
        else if (t.type === 'extension' && d.extension) void moveExtensionEntry(d.extension.id, d.extension.entry, t.ref, t.pos, d.extension.baseOrder);
        else if (t.type === 'column') moveColumn(d.id, t.index);
        else if (t.type === 'fav') {
          if (d.folder && isNamed(d.folder)) known(d.folder, one => placeFavorite(`~${one.id}/${one.doc}`, t.ref, t.pos));
          else placeFavorite(d.id, t.ref, t.pos);
        }
      } else if (commit && d.kind !== 'column' && d.kind !== 'extension' && document.elementFromPoint(d.lastX, d.lastY)?.closest('.row') === d.srcRow) {
        // 已开始拖动，落回原行也不打开文档或切换标签。保留多选的勾选和文件夹、合集的展开收起。
        if (d.folder && d.srcRow.dataset.pick && pickingIn(d.folder.id)) { if (!coveredIn(d.folder.id, d.folder.path)) togglePick(d.folder.id, d.srcRow.dataset.pick); }
        else if (d.folder?.dir) toggleExpandedKey(d.id);
        else if (d.kind === 'collection') toggleExpandedKey(collectionKey(d.id));
        else if (d.coll?.sub) toggleExpandedKey(collectionKey(d.coll.item));
      }
    }

    const onDown = (e: PointerEvent) => {
      // 交给系统的那次拖动还挂着（macOS 上系统不说已经结束；Windows 等外壳回答的那 2 秒）又按下：那一次已经结束了
      if (drag?.out?.handed && !drag.out.handed.fallback) { drag.out.spent = true; finish(false); }
      // 交过一次的拖动（后备以后系统的拖动才到、在外面松了键）还在：按着键是按不下去的，键早在页面看不到的地方松开了，那一次到此为止、什么都不改
      else if (drag?.started && drag.out?.spent) finish(false);
      if (e.button !== 0 || e.pointerType === 'touch') return;
      const target = e.target as Element;
      if (target.closest('input, .row-rename') || target.closest('button:not(.sec-toggle, .row-icon)')) return;
      const row = target.closest<HTMLElement>('.row');
      // 多选里按在一行选中的行上（batch-drag）：拖的是整批选中的（「全部文件」里没登记的文件那一行也行）
      const picked = row ? manyOf(row) : null;
      if (picked && row) {
        drag = { id: row.dataset.id ?? row.dataset.pick!, kind: 'folder', folder: picked.own, many: picked.many, srcRow: row,
          sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
        return;
      }
      // 本地文件夹的条目（阶段 P6）：只在它那一栏里拖（folderTarget）
      if (row?.dataset.scope === 'folder') {
        const folder = row.closest<HTMLElement>('.section[data-folder]')?.dataset.folder;
        if (!folder || !row.dataset.path || row.classList.contains('renaming')) return;
        // 旧版 Gallery 文档（2b）只能看，不在这里移动：迁移交给 Agent
        if (row.dataset.format === 'gallery-legacy') return;
        const dir = row.classList.contains('folder-dir');
        // 文档那一行的 data-id 是它的条目 ~fp-<文件夹 id>/<文件 id>；还没有文件 id 的（data-named）是 ~fp-<文件夹 id>/<路径>
        // 一页带着它的子页面（S3）：它的同名文件夹不是落点（几篇跟着走：kidsCount）
        const kids = !dir && row.dataset.kids ? { kids: row.dataset.kids, kidsCount: Number(row.dataset.kidsCount ?? 0) } : {};
        drag = { id: row.dataset.id!, kind: 'folder', folder: { id: folder, path: row.dataset.path, dir, ...(dir || row.dataset.named !== undefined ? {} : { doc: row.dataset.id!.slice(row.dataset.id!.indexOf('/') + 1) }), ...kids }, srcRow: row,
          sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
        return;
      }
      // 合集（3b）：顶层的合集那一行拖动 = 调整合集的顺序、放进别的合集（collOrderTarget）；里面一项（子合集也是）= 在这个合集里调整位置（collTarget）
      if (row?.dataset.scope === 'coll') {
        if (!row.dataset.coll || row.classList.contains('renaming')) return;
        const base = { srcRow: row, sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
        if (row.dataset.kind === 'coll' && !row.dataset.parent) drag = { ...base, id: row.dataset.coll, kind: 'collection' };
        else if (row.dataset.kind === 'coll') drag = { ...base, id: row.dataset.id!, kind: 'coll', coll: { collection: row.dataset.parent!, item: row.dataset.coll, sub: true } };
        else drag = { ...base, id: row.dataset.id!, kind: 'coll', coll: { collection: row.dataset.coll, item: row.dataset.item! } };
        return;
      }
      if (row?.dataset.scope === 'ext') {
        if (row.dataset.depth !== '0') return;
        const extension = workspaceStore.get().extensions.find(extension => extension.id === row.dataset.extension);
        const key = row.dataset.id!;
        const entry = key.slice(key.indexOf('/') + 1);
        if (!extension || extension.error || !extension.entries.some(item => item.id === entry)) return;
        drag = { id: key, kind: 'extension', extension: { id: extension.id, entry, baseOrder: extension.entries.map(item => item.id) }, srcRow: row,
          sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
        return;
      }
      // 「全部文件」里侧栏不列的文件、文件夹（data-scope="entry"）：只在桌面版拖（窗口里没有落点，只能拖出窗口，./dragOut.ts）；网页版和原来一样拖不动
      if (row?.dataset.scope === 'entry') {
        const folder = row.dataset.folder;
        if (!folder || !row.dataset.path || row.classList.contains('renaming') || !dragOutShell()) return;
        drag = { id: row.dataset.id ?? row.dataset.path, kind: 'entry', entry: { id: folder, path: row.dataset.path }, srcRow: row,
          sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
        return;
      }
      const head = row ? null : target.closest<HTMLElement>('.sec-head[data-column]');
      if (head) {
        const section = head.closest<HTMLElement>('.section')!;
        drag = { id: head.dataset.column!, kind: 'column', srcRow: section, sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
        return;
      }
      // 收藏里的一篇：在收藏里换位置
      if (row?.dataset.scope !== 'fav' || row.dataset.depth !== '0' || !row.dataset.id) return;
      drag = { id: row.dataset.id, kind: 'fav', srcRow: row, sx: e.clientX, sy: e.clientY, lastX: e.clientX, lastY: e.clientY, started: false, target: null };
    };
    const onMove = (e: PointerEvent) => {
      const d = drag;
      if (!d) return;
      const handed = d.out?.handed;
      if (handed && !handed.fallback) {
        // 交给系统以后：系统真接上了，页面就收不到指针移动。0.3 秒以内到的可能是路上的旧事件；之后不按键的：拖动已经结束（macOS 不说）；
        // 按着键的：系统的拖动没接上，当没交出去，接着在窗口里拖（后备；认回来的文件照样认，晚到了也不会多出副本）
        if (performance.now() - handed.since < LATE_MOVES) return;
        if (!(e.buttons & 1)) {
          // macOS：系统的拖动确实结束了；Windows：外壳还没回答（或刚回答）时页面的 drop 可能还在路上，拖动结束，认回来的文件的监听留到外壳回答以后 2 秒
          if (handed.answer?.started) endHeld(d, handed);
          else { d.out!.spent = true; finish(false); }
          return;
        }
        handed.fallback = true;
        d.out!.spent = true;
        if (d.ghost) d.ghost.hidden = false;
      }
      // 交过一次的拖动又收到不按键的移动：键是在页面看不到的地方松开的（后备以后系统的拖动才接上，在外面松了手：外壳的 ended 只说拖动结束了）。
      // 到此为止、什么都不改；不然影子跟着没按键的指针走，之后随手一点就当松开，插进页面块或移走文件（2026-12-21 评审）
      if (d.started && d.out?.spent && !(e.buttons & 1)) { finish(false); return; }
      d.lastX = e.clientX; d.lastY = e.clientY;
      d.buttons = e.buttons;
      if (!d.started) {
        if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 5) return;
        start();
      }
      // 出了窗口：落点收起，交给系统或者影子淡着；回来了照常
      if (outsideWindow(e.clientX, e.clientY)) { leaveWindow(d); return; }
      if (d.leaving) { d.leaving = false; d.ghost?.removeAttribute('data-leaving'); }
      // 在报告区的落点上时影子挪到指针右下方，不盖住指针下的插入线；回到侧栏，照按下时抓着它的那一点跟着走
      const into = overMain(e.clientX, e.clientY);
      const [dx, dy] = into ? [-GHOST_BESIDE, -GHOST_BESIDE] : [d.offX!, d.offY!];
      d.ghost!.style.transform = `translate(${e.clientX - dx}px, ${e.clientY - dy}px)`;
      if (!into) computeDrop(e.clientX, e.clientY);
    };
    const onUp = (e: PointerEvent) => {
      const d = drag;
      if (!d) return;
      // 交给系统以后的松开不算（Windows 上系统拖动开始时页面可能收到）：结束看外壳的回答、下一次不按键的移动
      if (d.out?.handed && !d.out.handed.fallback) { d.out.handed.up = true; return; }
      // 在窗口外松开（没交出去）：什么都不改
      if (d.started && (d.leaving || outsideWindow(e.clientX, e.clientY))) { finish(false); letGoOutside(d); return; }
      finish(true);
    };
    const onCancel = () => {
      const d = drag;
      if (!d || (d.out?.handed && !d.out.handed.fallback)) return;
      finish(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && drag?.started) { e.preventDefault(); e.stopImmediatePropagation(); finish(false); }
    };
    // Esc 也可能在松手很久以前就收起影子。拦下同一次拖动带来的点击和双击，下一次按下立即恢复。
    // 键盘或代码触发的 click（detail 为 0）不属于那次拖动。
    const onPressCapture = () => { suppressClick = false; };
    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick && e.detail > 0) { e.stopPropagation(); e.preventDefault(); }
    };
    const onDragStart = (e: DragEvent) => e.preventDefault();

    scroller.addEventListener('pointerdown', onDown);
    scroller.addEventListener('dragstart', onDragStart);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPressCapture, true);
    window.addEventListener('click', onClickCapture, true);
    window.addEventListener('dblclick', onClickCapture, true);
    return () => {
      drag?.out?.handed?.stopOwn();
      scroller.removeEventListener('pointerdown', onDown);
      scroller.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPressCapture, true);
      window.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('dblclick', onClickCapture, true);
    };
  }, [scrollRef, lineRef]);
}

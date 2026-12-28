import { ExtensionSlot } from '../extensions/runtime';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Icon, pictureIconUrl } from '../../components/Icon';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { devicePx, hairline, usePixelRatio } from '../../lib/devicePixels';
import { useStore } from '../../lib/store';
import { cls, kbd, MOD } from '../../lib/util';
import { can, command, sessionStore, waitForSession, type SessionState } from '../../session/sessionStore';
import { paneFrame } from '../../session/frames';
import { bindPane, paneStore } from '../../session/panes';
import { otherSlot, splitStore, type PaneId } from '../../state/split';
import { currentDocument, currentPage, extensionEntry, extensionUnreadable, facesOf, navStore, tabGone, type NavState } from '../../state/navigation';
import { pairedSourcePane } from '../../state/splitNav';
import { copyAllSource, enterSource, faceGoing, leaveSource, saveSourceCopy } from '../../state/sourceView';
import { docSessionsStore } from '../../state/doc-sessions';
import { tabKey, type TabFace } from '../../state/tabs';
import { SourceChip, useHanding } from './SourceFace';
import {
  clearSuppressPeek, isPeekSuppressed, leavePeekTrigger, setExpanded, setMobileOpen, showPeek, sidebarStore,
} from '../../state/sidebar';
import { addLooseFolder, copyMigrationAsk, copyPageContent, copyPageRich, copyTextReference, savedFirst, createCustomPage, externalEditorTip, keepWorkbookOriginal, openInExternalEditor, renameCustomPage, toggleFavorite } from '../../workspace/commands';
import { openExport } from '../transfer/TransferDialogs';
import { renameNewPage } from '../sidebar/SidebarHead';
import { pageOf, pageTitle, reportTitle, workspaceStore } from '../../workspace/store';
import { useSessionIcon, useSessionTitle } from '../report/useSessionTitle';
import { DEFAULT_TAB_ICON, iconUrl } from '../../../../shared/emoji/icon-value.mjs';
import { outlineOpen, setOutlineOpen } from '../../../../shared/preferences.mjs';
import { pageMenuEntries } from '../sidebar/reportMenus';
import { openHistory } from '../history/HistoryDialog';
import { openIsolatedPreview } from '../isolated/IsolatedPreview';
import { openPresentation } from '../present/Presentation';
import { RenameInput, renamingNow, startRename, stopRename, useRenaming } from '../sidebar/RenameInput';
import { AnnotateButton } from '../annotate/AnnotateButton';
import { BacklinksButton } from '../backlinks/BacklinksButton';
import { LookCard, fullWidthEntry, holdsWideDatabases, holdsWideTables, wideDatabasesEntry, wideTablesEntry } from './LookMenu';
import { DataFacts, DataTools, foldedToolEntries, givesTools, predictedBar, rememberBar, rememberedBar } from './DataBar';
import { DocFacts } from './DocFacts';
import { jsonLevelsEntry } from './JsonLevels';
import { convertEntry } from '../sidebar/convertMenu';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { TabBar, TabNames, filePathOf, nameTip, useTabbed } from './TabBar';
import { moreEntries, pathEntries, type MoreGroups } from './pathEntries';
import { FileStateLine, fileStateOf } from '../report/DocNotice';
import { openFolderSettings } from '../sidebar/FolderSettings';
import { allFilesOf, treeStore } from '../../state/tree';
import type { MenuEntry } from '../../components/Menu';
import { sideFaceEntries } from './sideFaces';
import { desktopFrame, useFrameRoom } from '../../desktopFrame';
import { miniWindow } from '../../windowKind';
import { backToMain } from '../../state/windowHandoff';
import { FileTopbar } from '../preview/FileBar';
import { BarPane, barPlace } from './barPane';
import './topbar.css';
import { t } from '../../../../shared/i18n/index.mjs';

/** 正在保存超过这么久（毫秒）才说「正在保存…」：本机的一次保存只要几十毫秒，说了也只是一闪 */
const SLOW_SAVE = 400;

/**
 * 已保存 → 待保存／正在保存…：改动不到这么久（毫秒）就又存好了，顶栏的字从头到尾不换（不然每次存都是一闪）。
 * 比页面自动保存的等待（停笔 1.6 秒才提交，editor/page/autosave.mjs IDLE）加上一次提交（量到过 0.3 秒）略长：平常打几个字、停下、存好，
 * 字不动；只有这么久还没存好（连着打了很久、慢盘、卡住了）才说待保存
 */
const SAVE_QUIET = 2500;
/** 待保存／正在保存… 一旦显示出来，至少停这么久（毫秒）才换回 已保存（刚出现就消失，同样是闪） */
const SAVE_SHOWN = 400;

/** on 已经连着开了 ms 毫秒（关掉时马上是 false） */
function useLasting(on: boolean, ms: number) {
  const [lasted, setLasted] = useState(false);
  useEffect(() => {
    setLasted(false);
    if (!on) return;
    const timer = window.setTimeout(() => setLasted(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return on && lasted;
}

/** calm：已保存；busy：待保存、正在保存…；alert：要用户留意的（冲突、内容待处理、离线），出现和消失都不等 */
type Badge = { text: string; tone: 'muted' | 'warn' | 'danger'; kind: 'calm' | 'busy' | 'alert'; /** 一时存不进去（flags.held）：马上说，不缓冲 */ held?: boolean };

/**
 * 会话状态 → 顶栏上的状态文字（只显示报告页如实上报的状态位）。正在保存不到 SLOW_SAVE 时还说「待保存」：
 * 慢的时候（大文档、慢的磁盘）才说正在保存…；已保存和待保存之间来回的缓冲在 useSteadyBadge。
 */
function sessionBadge(s: SessionState, slowSave: boolean): Badge | null {
  if (!s.connected) return null;
  const f = s.flags;
  // 普通网页原地改字（hi-inplace）：双击进编辑、存的那一下都不出字（用户不要多出来的界面），只有没存上、字还在页面上时说待保存
  if (s.commands.includes('inplace')) return f.pending ? { text: t('待保存'), tone: 'muted', kind: 'busy' } : f.conflicts > 0 || f.offline ? sessionBadgeAlert(f) : null;
  if (f.conflicts > 0) return { text: f.unfit > 0 ? t('{0} 处内容待处理', f.conflicts) : t('{0} 处冲突待处理', f.conflicts), tone: 'danger', kind: 'alert' };
  if (f.offline) return { text: t('离线：修改暂存在浏览器'), tone: 'warn', kind: 'alert' };
  // 纯文本页的一批被服务端挡着（别的程序开着文件或刚追加过、或一直在写）：说清原因，读者的字在页面和浏览器里，等它停下自动再存
  if (f.waiting === 'held') return { text: t('文件正被别的程序打开或写入，等它停下再存'), tone: 'muted', kind: 'busy' };
  if (f.waiting === 'busy') return { text: t('文件一直在被别的程序修改，等它停下再存'), tone: 'muted', kind: 'busy' };
  if (f.saving) return { text: slowSave ? t('正在保存…') : t('待保存'), tone: 'muted', kind: 'busy' };
  if (f.pending) return { text: t('待保存'), tone: 'muted', kind: 'busy', held: f.held };
  if (f.editing) return { text: t('已保存'), tone: 'muted', kind: 'calm' };
  return null;
}

function sessionBadgeAlert(f: SessionState['flags']): Badge | null {
  if (f.conflicts > 0) return { text: t('{0} 处冲突待处理', f.conflicts), tone: 'danger', kind: 'alert' };
  if (f.offline) return { text: t('离线：修改暂存在浏览器'), tone: 'warn', kind: 'alert' };
  return null;
}

/** 两个状态里要紧的那一个（要留意的 > 待保存、正在保存 > 已保存；同一类先看危险的） */
const BADGE_RANK = { calm: 1, busy: 2, alert: 3 } as const;
function worseBadge(one: Badge | null, other: Badge | null): Badge | null {
  if (!one || !other) return one ?? other;
  const rank = (badge: Badge) => BADGE_RANK[badge.kind] * 2 + (badge.tone === 'danger' ? 1 : 0);
  return rank(other) > rank(one) ? other : one;
}

/**
 * 保存状态不闪：已保存 变成 待保存／正在保存… 时先不换字，连着 SAVE_QUIET 毫秒都还没存好才换（这之前又存好了的，字一直是
 * 已保存）；显示出来之后，存好了也至少再停 SAVE_SHOWN 毫秒才换回 已保存。页面知道一时存不进去的（held：Excel 正开着这个文件）
 * 马上说待保存：旁边的记号已经说了原因，不能还说已保存（2026-12-28）。冲突、内容待处理、离线这些要留意的，和别的
 * 状态之间的切换都不缓冲，页面关闭前没存的提示也在页面那边，不经过这里。
 */
function useSteadyBadge(raw: Badge | null): Badge | null {
  const [held, setHeld] = useState(raw);
  const rawRef = useRef(raw);
  rawRef.current = raw;
  const since = useRef(Date.now()); // held 这一类（calm、busy）是什么时候开始显示的
  const heldKind = held?.kind ?? 'none';
  const rawKind = raw?.kind ?? 'none';
  const holding = (heldKind === 'calm' && rawKind === 'busy' && !raw?.held) || (heldKind === 'busy' && rawKind === 'calm');
  useEffect(() => {
    const latest = rawRef.current;
    if (!holding) {
      if (heldKind !== (latest?.kind ?? 'none')) since.current = Date.now();
      setHeld(prev => (prev?.text === latest?.text && prev?.tone === latest?.tone && prev?.kind === latest?.kind ? prev : latest));
      return;
    }
    const wait = rawKind === 'busy' ? SAVE_QUIET : Math.max(0, SAVE_SHOWN - (Date.now() - since.current));
    const timer = window.setTimeout(() => {
      since.current = Date.now();
      setHeld(rawRef.current);
    }, wait);
    return () => clearTimeout(timer);
  }, [holding, heldKind, rawKind, raw?.text, raw?.tone]);
  return holding ? held : raw;
}

/** 页面换下来的空当里「已保存」最多留这么久（毫秒）：量到的空当 150–400 ms；新的一页一直没连上时不一直说已保存 */
const BADGE_GAP = 2000;

/**
 * 同一份文档换视图、页面重新载入时，离开的那一页先摘下、新的一页画好才连上，中间几百毫秒没有页面说话：这时顶栏的「已保存」留着，
 * 不灭一下又亮（视觉检查 2026-12-16：进、出源码视图时「已保存」消失 150–400 ms 再出现）。只留「已保存」这种平常的（calm）；
 * 换到别的文档、过了 BADGE_GAP、新的一页连上了，都照它说的
 */
function useBadgeAcrossGap(current: string | null, session: SessionState, raw: Badge | null): Badge | null {
  const last = useRef<{ slug: string | null; badge: Badge | null }>({ slug: null, badge: null });
  const mine = current !== null && session.slug === current && session.connected;
  if (mine) last.current = { slug: current, badge: raw };
  const held = !mine && current !== null && last.current.slug === current && last.current.badge?.kind === 'calm';
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    setExpired(false);
    if (!held) return;
    const timer = window.setTimeout(() => setExpired(true), BADGE_GAP);
    return () => clearTimeout(timer);
  }, [held, current]);
  return held && !expired ? last.current.badge : raw;
}

/**
 * 页面往下滚过了没有（顶栏下面那条细线跟着它）。听显示着的那一页的滚动（同源的页面；另一个源的在线网页听不了，就当没滚）：
 * 报告区换了页面（重新显示时换过 iframe）、页面自己重新载入了，都跟过去。pane：这条顶栏那一栏的页面（每栏一条顶栏，第 88 条）；不给是焦点栏的
 */
function usePageScrolled(key: unknown, pane?: PaneId) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const main = document.querySelector('.main');
    let frame: HTMLIFrameElement | null = null;
    let heard: Window | null = null;
    // 表格和流式大文本固定在窗口里，只有主滚动区代表阅读位置。不要让搜索结果或正文里的小滚动区触发顶栏。
    const check = (event?: Event) => {
      try {
        const doc = heard?.document;
        const target = event?.target;
        if (target && target !== doc && !(target as Element).hasAttribute?.('data-gallery-scroll-root')) return;
        const root = !event ? doc?.querySelector('[data-gallery-scroll-root]') : target !== doc ? target as Element : null;
        setScrolled(Boolean(heard && (heard.scrollY > 0 || (root?.scrollTop ?? 0) > 0)));
      } catch { setScrolled(false); }
    };
    const unhear = () => {
      try { heard?.removeEventListener('scroll', check, true); } catch { /* 另一个源 */ }
    };
    const hear = () => {
      unhear();
      heard = frame?.contentWindow ?? null;
      try { heard?.addEventListener('scroll', check, { capture: true, passive: true }); } catch { heard = null; }
      check();
    };
    const follow = () => {
      const shown = paneFrame(pane);
      if (shown === frame) return;
      frame?.removeEventListener('load', hear);
      frame = shown;
      frame?.addEventListener('load', hear);
      hear();
    };
    follow();
    const swapped = new MutationObserver(follow);
    if (main) swapped.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-pending'] });
    return () => {
      swapped.disconnect();
      frame?.removeEventListener('load', hear);
      unhear();
    };
  }, [key, pane]);
  return scrolled;
}

/**
 * 分屏时每栏一条顶栏（用户 2026-12-18 第 88 条：“拖中间的分隔线时，两条顶栏跟着变宽变窄；窄到放不下时，工具收进「···」”）：这一栏的顶栏放不下的时候
 * （标签条横着滚了，或者单个标签时名字被挤短：左边一点空也没剩、名字还是被截了），页面给的工具（CSV、JSONL、Excel 的搜索、筛选、排序、表格设置，
 * 普通网页的批注、预览宽度，源码视图的查找、显示：DataBar.tsx 的 bar.tools）都收进「···」，排在文件操作后面（foldedToolEntries）；地方够了就回到顶栏上。
 * 每次从不收量起（和文件视图的 FileBar.tsx useSqueeze 一样），所以不会来回跳；顶栏变宽变窄、标签和名字变了、工具换了都重量。单栏照旧不收（窄窗口时左边照旧挤）。
 * 别的：「几分钟前编辑」、视图切换的字、面包屑前面几级、平常的保存状态先按这一栏的宽收（topbar.css 的 @container topbar），文件视图的工具照它们自己的收法。
 * finding：搜索框开着（FindField.tsx，它总在顶栏上）。单栏里这时窄到左边剩不下 NAME_ROOM 也收，别的工具给它让地方（用户 2026-12-28）
 */
const NAME_ROOM = 200;
function useToolFold(split: boolean, finding: boolean) {
  const on = split || finding;
  // 回调 ref：这一条顶栏换成别的样子（标签条整页、文件视图）再换回来时，换上来的那个 header 也量
  const [header, setHeader] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!header) return;
    const set = (fold: boolean) => { if (header.hasAttribute('data-fold') !== fold) header.toggleAttribute('data-fold', fold); };
    if (!on) {
      set(false);
      return;
    }
    const squeezed = () => {
      if (!split) return (header.querySelector('.tb-left')?.clientWidth ?? NAME_ROOM) < NAME_ROOM;
      const strip = header.querySelector<HTMLElement>('.tb-left .doc-tabs');
      if (strip) return strip.scrollWidth > strip.clientWidth + 1;
      const left = header.querySelector<HTMLElement>('.tb-left');
      const name = header.querySelector<HTMLElement>('.crumb[data-current] .t');
      if (!left || !name || name.scrollWidth <= name.clientWidth + 1) return false;
      const used = Math.max(...[...left.children].map(child => child.getBoundingClientRect().right));
      return left.getBoundingClientRect().right - used < 2;
    };
    const fit = () => {
      const strip = header.querySelector('.doc-tabs');
      const at = strip?.scrollLeft ?? 0;
      set(false);
      if (header.querySelector('.tb-data-tool') && squeezed()) set(true);
      // 量的那一下标签条可能窄到没有，滚动位置跟着没了：放回去，活动的标签还在看得见的地方
      if (strip && strip.scrollLeft !== at) strip.scrollLeft = at;
    };
    fit();
    const sized = new ResizeObserver(fit);
    sized.observe(header);
    const changed = new MutationObserver(fit);
    changed.observe(header, { childList: true, subtree: true, characterData: true });
    return () => {
      sized.disconnect();
      changed.disconnect();
      set(false);
    };
  }, [on, split, header]);
  return [header, setHeader] as const;
}

/**
 * 两栏并排时每栏按自己的宽度收起工具。底线由这一栏的标签数和滚动状态决定。
 */
function useSideBySide() {
  return useStore(splitStore, state => state.other !== null && !state.folded);
}

/** 侧栏收起时展开按钮占到框左边多远（px）：顶栏的左内边距 12、按钮的左外边距 1、宽 28、右外边距 4（topbar.css .app.sb-collapsed .tb-menu） */
const MENU_ROOM = 12 + 1 + 28 + 4;
/** 桌面版的窗口按钮左边那一小块能拖动窗口的地方（desktop-frame.css .tb-drag），整页打开的多维表格时 */
const DRAG_ROOM = 40;

/**
 * 整页打开的多维表格把顶栏让给自己的头时，侧栏收起时的展开按钮照旧浮在框的左上角：告诉页面它占到框左边多远（命令 full-room），
 * 页面的头从它右边开始（面包屑在平常顶栏的面包屑那个位置）。页面连上时、侧栏收起或展开时都说一次，不管这时有没有整页打开：
 * 页面上自己的「整页打开」一按下，头就在对的地方，不等工作台
 */
function useFullRoom(session: SessionState, collapsed: boolean, tabbed: boolean, { pane, start = true, end = true }: { pane?: PaneId; start?: boolean; end?: boolean } = {}) {
  const able = can('full-room', session);
  // 桌面版（desktopFrame.ts）：左边还有 macOS 的红绿灯（侧栏收起时展开按钮在它右边），右边是窗口按钮和它左边一小块拖窗口的地方（right；比它旧的页面不认，只看 left）。
  // 返回、前进不在顶栏里了（用户 2026-12-16，desktopNav.ts）：侧栏展开时左边什么都不让，收起时只让展开按钮（和浏览器里一样的 45）和红绿灯
  const room = useFrameRoom();
  // 有标签时（TabBar.tsx）顶栏不让给整页的多维表格（照常一行在框的上面），页面的头不用给谁让地方
  // 分屏时每栏一条顶栏（第 88 条）：展开按钮、红绿灯只在左边那一条（start），窗口按钮只在右边那一条（end）；说给这一栏的页面（bindPane），不是焦点栏的
  const left = tabbed || !start ? 0 : collapsed ? MENU_ROOM + (desktopFrame ? room.left : 0) : 0;
  const right = desktopFrame && !tabbed && end ? room.right + DRAG_ROOM : 0;
  useEffect(() => {
    if (able) void (pane ? bindPane(pane).command : command)('full-room', right ? { left, right } : { left });
  }, [able, left, right, session.slug, session.connected, pane]);
}

/**
 * 顶栏：侧栏收起时的展开按钮、面包屑（打开着的文档和它的上级）、会话状态，右边是「N 个引用」（有人引用时，features/backlinks/）、批注、收藏和「更多操作」。
 * 打开的是自定义页时左边只有它的标题（点它回到顶部），右边只有 ···（页的菜单，pageMenuEntries，和侧栏里那一行的一样），它的第一项是「添加自定义块」（页面连上、有画布、能回答 add-card 时）：
 * 收藏、字体与布局、目录、批注、导出、复制页面内容、演示视图都是文档才有的。
 * 打开的是扩展提供的有网址的条目时没有顶栏（网页占满内容区）。打开的是文件夹里的文档时：它的名字（点它回到顶部）、保存状态、批注、收藏和「更多操作」。
 * 开着两个以上标签时（state/tabs.ts，docs/workbench.md「Document tabs」；桌面版、浏览器版一样），这几种样子左边的面包屑和保存状态都换成标签条（TabBar.tsx），
 * 右边的按钮照各自原样；整页打开的多维表格这时也照常有这一行（不然没地方切回别的标签）。
 * 分屏时每栏一条（用户 2026-12-18 第 88 条，./barPane.ts）：pane 是它那一栏（ReportView.tsx PaneView 画在那一栏的最上面），读那一栏显示的、那一栏的会话、
 * 那一栏自己的标签（两栏并排时每一栏都有标签条，只有一个标签也有 ×：0.5.2，排查记录 5.3；第 88 条原来只有一个标签时是单栏的样子，没有 ×）；展开按钮在左边那一条的最左（start），窗口按钮让在右边那一条的最右（end）。
 * 不给 pane（ReportView 在还没有文档时自己画的那一条）是焦点栏的，两头都是
 */
/** 没有页面给的视图和工具时（源码视图的页面还没连上；Markdown 文档视图）的顶栏那一段 */
const NO_BAR = { views: [], tools: [], facts: [] };
/** 普通网页的标题改名框（RenameInput 的 'title' 一处，和自定义页的 slug 分开） */
const webTitleKey = (slug: string) => `doc:${slug}`;
/** 面包屑上的字：空白折成一个空格、去掉两头（同服务的 titleOf、页面的 web-title.mjs foldTitle） */
const foldWords = (words: string) => words.replace(/\s+/g, ' ').trim();
/**
 * 普通网页的标题改名框怎么开（hi-title，startRetitle 量的）：from 是开框时面包屑上的字（页面拿它找读者改了哪一处）；words、selection 是框里先放的字和选区
 * （重开时是读者打的字，光标在读者打字的地方）；width：面包屑时框至少这么宽（面包屑原来的宽，不少于 220）；float：有标签时框浮在标签条上的位置
 * （相对顶栏：从活动标签的字的起点往右，高和标签一样，宽的下限盖住活动标签剩下的部分，上限同面包屑、不碰右边的按钮）
 */
type WebRename = { from: string; words: string; selection?: [number, number]; width: number; float: { left: number; top: number; height: number; minWidth: number; maxWidth: number } | null };

export function Topbar({ pane }: { pane?: PaneId } = {}) {
  return <BarPane.Provider value={pane ?? null}><TabNames /><PaneTopbar given={pane} /></BarPane.Provider>;
}

function PaneTopbar({ given }: { given?: PaneId }) {
  // 高 44px，取整到物理像素：报告区 iframe 的上边就是它（同侧栏的宽度，lib/devicePixels.ts）；
  // 滚动后底下那条线的粗细也取整到物理像素（--hairline），线就贴着这个整像素的底，125% 下不带毛边
  const ratio = usePixelRatio();
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--topbar-h', `${devicePx(44, ratio, 2)}px`);
    document.documentElement.style.setProperty('--hairline', `${hairline(ratio)}px`);
  }, [ratio]);
  const ws = useStore(workspaceStore);
  // 这一条是哪一栏的（每栏一条顶栏，第 88 条）：焦点栏的读 navStore.current，另一栏的读 splitStore.other.target；放在左边、右边（barPlace）
  const focus = useStore(splitStore, state => state.focus);
  const otherPane = useStore(splitStore, state => state.other);
  const start = useStore(splitStore, state => barPlace(state, given ?? null).start);
  const end = useStore(splitStore, state => barPlace(state, given ?? null).end);
  const pane = given ?? focus;
  const focused = pane === focus;
  const navAll = useStore(navStore);
  const nav: NavState = focused ? navAll : { ...navAll, current: otherPane?.pane === pane ? otherPane.target : null };
  const current = currentDocument(nav);
  const pageSlug = currentPage(nav);
  const page = pageSlug ? pageOf(pageSlug, ws) : undefined;
  const mobile = useStore(sidebarStore, s => s.mobile);
  const paneSession = given ? paneStore(given) : sessionStore;
  const session = useStore(paneSession);
  const slowSave = useLasting(Boolean(session.connected && session.flags.saving), SLOW_SAVE);
  // 分屏里另一栏显示着同一个文件（另一种视图：文档视图和源码、表格和原文，split-live）：它的状态也算进来，标签上的点、顶栏的状态说两栏里要紧的
  // 那一个（视觉检查 2026-12-17：文档视图还有字只留在这台电脑上，焦点挪到源码那一栏，共用的标签上的点就没了，看起来像已经保存）
  const sessionA = useStore(paneStore('a'));
  const sessionB = useStore(paneStore('b'));
  const besidePane = otherPane ? otherSlot(pane) : null;
  const beside = besidePane === 'a' ? sessionA : besidePane === 'b' ? sessionB : null;
  const besideBadge = beside && current !== null && beside.slug === current && beside.connected ? sessionBadge(beside, false) : null;
  const steadyBadge = useSteadyBadge(useBadgeAcrossGap(current, session, session.slug === current ? worseBadge(sessionBadge(session, slowSave), besideBadge) : null));
  // 单栏时随页面滚动显示底线，开着几个标签都一样；两栏并排时常显（topbar.css .scrolled、.tb-split）。
  const scrolled = usePageScrolled(`${nav.current?.kind}:${nav.current?.slug}:${session.slug}:${session.connected}`, given);
  const sideBySide = useSideBySide();
  // 「更多」开着时它的按钮是按下的样子：每栏一条顶栏时各认各的（不然两个「···」一起按下去）
  const moreKey = given ? `topbar-more:${given}` : 'topbar-more';
  const moreOpen = usePopoverOwner(moreKey);
  // 从文档视图往源码视图去、还在交接（state/sourceView.ts faceGoing）：顶栏先放一个淡的「源码 ×」
  const going = useStore(faceGoing);
  const handing = useHanding().shown;
  const goingSeen = useRef<TabFace | null>(null);
  const renamingPage = useRenaming(pageSlug ?? '', 'title');
  useEffect(() => (focused ? stopRename : undefined), [pageSlug]); // 换了页面：标题上的改名框不跟着去（只看焦点栏的：另一栏换页不碰这一栏的改名框）
  const liveTitle = useSessionTitle(current, paneSession);
  const liveIcon = useSessionIcon(current, paneSession);
  // 普通网页的标题（「···」› 修改网页标题，hi-title）：面包屑原地变成改名框，和自定义页的一样；换了文档也收起
  const renamingWeb = useRenaming(current ? webTitleKey(current) : '', 'title');
  useEffect(() => (focused ? stopRename : undefined), [current]);
  // 框怎么开（上面 WebRename）；回车以后、页面写完以前面包屑和浏览器标签页上先显示的新字（hi-title 的视觉检查：回车就收框，不等页面两次往返）
  const [webRename, setWebRename] = useState<WebRename | null>(null);
  const [pendingTitle, setPendingTitle] = useState<{ slug: string; words: string } | null>(null);
  const [header, foldRef] = useToolFold(sideBySide, Boolean(session.bar?.find));
  const currentRef = useRef(current);
  currentRef.current = current;
  // 有标签时框浮在哪（相对顶栏）：活动标签的名字的起点、标签的上沿和高；没有活动标签时 null
  const floatAt = (): WebRename['float'] => {
    const tab = header?.querySelector<HTMLElement>('.doc-tab.active');
    const name = tab?.querySelector<HTMLElement>('.doc-tab-name');
    if (!header || !tab || !name) return null;
    const bar = header.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const words = name.getBoundingClientRect();
    const tools = header.querySelector<HTMLElement>('.tb-right')?.getBoundingClientRect().left ?? bar.right;
    const minWidth = box.right - words.left;
    return { left: words.left - bar.left, top: box.top - bar.top, height: box.height, minWidth, maxWidth: Math.max(minWidth, Math.min(480, window.innerWidth * 0.45, tools - 8 - words.left)) };
  };
  // 框开着时窗口变了宽、标签条横着滚了：框跟着活动标签挪（字照旧，不重开）
  const floating = renamingWeb && Boolean(webRename?.float);
  useEffect(() => {
    if (!floating) return undefined;
    const follow = () => setWebRename(now => (now?.float ? { ...now, float: floatAt() ?? now.float } : now));
    const strip = header?.querySelector('.doc-tabs');
    const resize = new ResizeObserver(follow);
    if (header) resize.observe(header);
    window.addEventListener('resize', follow);
    strip?.addEventListener('scroll', follow, { passive: true });
    return () => { resize.disconnect(); window.removeEventListener('resize', follow); strip?.removeEventListener('scroll', follow); };
  }, [floating, header]); // eslint-disable-line react-hooks/exhaustive-deps
  const report = current ? ws.reports[current] : undefined;
  const collapsed = useStore(sidebarStore, s => s.mobile || !s.expanded);
  const drawerOpen = useStore(sidebarStore, s => s.mobile ? s.mobileOpen : s.expanded || s.peek);
  // 开着两个以上标签、或者分屏（桌面版、浏览器版一样）：面包屑和保存状态换成标签条（TabBar.tsx），顶栏照旧一行，右边的按钮照旧
  const tabbed = useTabbed(given);
  useFullRoom(session, collapsed, tabbed, { pane: given, start, end });
  const entryKey = nav.current?.kind === 'extension' ? nav.current.slug : null;
  // 扩展的文件暂时读不出来时（条目都不见了），打开着的条目照旧显示：顶栏留着最后读到的它
  const lastEntry = useRef<{ key: string; found: NonNullable<ReturnType<typeof extensionEntry>> } | null>(null);
  const read = entryKey ? extensionEntry(entryKey, ws) : undefined;
  if (read && entryKey) lastEntry.current = { key: entryKey, found: read };
  const provided = read ?? (entryKey && extensionUnreadable(entryKey, ws) && lastEntry.current?.key === entryKey ? lastEntry.current.found : undefined);

  // 点击收起侧栏后，鼠标离开 ≡ 所在位置才允许再次浮出
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (isPeekSuppressed() && !(e.target as Element).closest?.('#tbMenu')) clearSuppressPeek();
    };
    document.addEventListener('mousemove', onMove, { passive: true });
    return () => document.removeEventListener('mousemove', onMove);
  }, []);

  const pending = pendingTitle && pendingTitle.slug === current ? pendingTitle.words : null;
  // 标题就是文件名的那几种（表格、工作簿、纯文本，givesTools）：页面报的是它打开时的名字，改了名以列表里现在的为准，马上跟着变
  const ownName = liveTitle !== undefined && report?.format !== 'gallery-legacy' && report && givesTools(report) ? report.name : undefined;
  const title = page ? pageTitle(page) : provided ? provided.entry.title : pending ?? ownName ?? liveTitle ?? reportTitle(report);
  const shown = Boolean(report || page || provided);
  // 浏览器标签页的标题、图标跟着焦点栏（分屏时另一栏的顶栏不改它们）
  useEffect(() => {
    if (focused) document.title = shown ? `${title} · Gallery` : 'Gallery';
  }, [focused, shown, title]);
  // 浏览器标签页的图标：打开的文档的页面图标（文档页上换了的先用），没有就是默认的文档图标（侧栏里没有图标的文档那个）。
  // 不能给空图：Chrome 碰到没有图或加载不出的图，会一直显示上一张，没图标的文档就顶着上一个文档的图标。
  // 所以先把图加载出来再换，加载不出（图片文件没了、表情包里没有）也用默认图标。
  const icon = page ? page.icon : provided ? provided.entry.icon ?? provided.extension.icon ?? null : report ? (liveIcon !== undefined ? liveIcon : report.icon) : null;
  // 文档自己的图片（上传的、自定义表情）和侧栏那一行同一个地址；别的按值取，不用知道是哪一篇的
  const picture = report ? pictureIconUrl(icon, { folder: report.workspace, file: fileOfEntry(current), format: report.format }) : null;
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link || !focused) return;
    if (!icon || !(current || pageSlug || entryKey)) {
      link.href = DEFAULT_TAB_ICON;
      return;
    }
    const href = picture ?? (icon.startsWith('data:image/') ? icon : iconUrl(icon, null, { tab: true })); // 扩展条目的图标可以是 data: 地址
    let stale = false;
    const probe = new Image();
    probe.onload = () => { if (!stale) link.href = href; };
    probe.onerror = () => { if (!stale) link.href = DEFAULT_TAB_ICON; };
    probe.src = href;
    return () => { stale = true; };
  }, [focused, icon, picture, current, pageSlug, entryKey]);

  const menuButton = (
    <button
      id="tbMenu"
      className="icon-btn tb-menu"
      aria-label={t('展开侧边栏')}
      aria-controls="sidebar"
      aria-expanded={drawerOpen}
      data-tip={mobile ? t('打开侧边栏') : t('锁定展开侧边栏')}
      data-sub={mobile ? undefined : `${MOD}\\`}
      onMouseEnter={() => { if (!isPeekSuppressed()) showPeek(); }}
      onMouseLeave={() => { clearSuppressPeek(); leavePeekTrigger(); }}
      onClick={event => {
        if (mobile) setMobileOpen(true);
        else setExpanded(true);
        if (!event.detail) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.sb-toggle')?.focus({ preventScroll: true }));
      }}
    >
      <Icon name="sidebar" />
    </button>
  );
  // 桌面版的小窗口（windowKind.ts，0.5.2 窗口方案 2.3）没有侧栏：展开按钮的位置（同一个大小、同一处，macOS 上在红绿灯右边，tb-menu 的样子）
  // 换成返回箭头，规格的原话：“小窗口原侧栏按钮的位置改为返回箭头。点击后在完整 Gallery 主窗口打开或定位当前文件，保留刚才的编辑内容。
  // 其余快速浏览标签仍留在小窗口”（state/windowHandoff.ts backToMain：活动标签移到主窗口，最后一个移走了就关掉小窗口）
  const mini = miniWindow();
  const backButton = (
    <button
      id="tbBack"
      className="icon-btn tb-menu tb-back"
      aria-label={t('在主窗口中打开')}
      data-tip={t('在主窗口中打开')}
      onClick={() => void backToMain()}
    >
      <Icon name="arrowLeft" />
    </button>
  );
  // 顶栏左边的控件：侧栏收起时的展开按钮（桌面版的窗口里也只有它：返回、前进的按钮 2026-12-16 拿掉了，用菜单、快捷键和鼠标侧键，desktopNav.ts），
  // 小窗口里是返回箭头。分屏时只在左边那一条（start）：右栏的顶栏最左边就是它的面包屑或标签条
  const leftControls = start ? (mini ? backButton : menuButton) : null;
  // 每栏一条顶栏时它在哪一头（desktop-frame.css：tb-start 让开 macOS 的红绿灯，tb-end 让开 Windows 的窗口按钮）
  const place = cls(start && 'tb-start', end && 'tb-end');

  // 自定义页：左边只有标题，点它回到顶部（滚下去了的话）；右边只有 ···，页的菜单（pageMenuEntries）：重命名就在这里的标题上改（和侧栏那一行的改名框一样，
  // 改的是 page.json 的标题）；菜单的第一项「添加自定义块」，页面在自己的框里打开卡片库（放在 ··· 按钮下面、右边对齐，加到页面的第一块画布）
  if (page) {
    const addCard = async (button: HTMLElement) => {
      const frame = paneFrame();
      const at = button.getBoundingClientRect();
      const box = frame?.getBoundingClientRect();
      const anchor = box ? { left: at.left - box.left, right: at.right - box.left, top: at.top - box.top, bottom: at.bottom - box.top } : undefined;
      const reply = await command('add-card', { anchor });
      if (!reply.ok) toast(t('现在不能添加自定义块'), { tone: 'error' });
    };
    return (
      <header className={cls('topbar', 'tb-page', place, scrolled && 'scrolled', tabbed && 'tb-tabbed', sideBySide && 'tb-split')}>
        <div className="tb-left">
          {leftControls}
          {tabbed ? (
            <TabBar
              pane={given}
              onCurrent={() => { if (can('scroll-top', session)) void command('scroll-top'); }}
              editing={renamingPage ? <RenameInput title={title} label={t('页面标题')} onSave={value => void renameCustomPage(page.slug, value)} /> : undefined}
            />
          ) : <div className="crumbs">
            <span className="crumb-wrap">
              {renamingPage ? (
                <span className="crumb crumb-rename" data-current>
                  <RenameInput title={title} label={t('页面标题')} onSave={value => void renameCustomPage(page.slug, value)} />
                </span>
              ) : (
                <button className="crumb" data-current onClick={() => { if (can('scroll-top', session)) void command('scroll-top'); }}>
                  <span className="t" data-tip-cut="">{title}</span>
                </button>
              )}
            </span>
          </div>}
        </div>
        <div className="tb-right">
          <ExtensionSlot name="topbar-end" active={focused} />
          <button
            className={cls('icon-btn', moreOpen && 'menu-open')}
            data-tip={t('更多操作')}
            aria-label={t('操作')}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={e => {
              const button = e.currentTarget;
              openMenu(button, pageMenuEntries(page.slug, {
                inTopbar: true,
                onRename: () => startRename(page.slug, 'title'),
                onAddCard: can('add-card') ? () => void addCard(button) : undefined,
                onNewPage: () => void createCustomPage(page.slug, renameNewPage),
              }), { placement: 'bottom-end', ownerKey: moreKey });
            }}
          >
            <Icon name="moreLg" />
          </button>
        </div>
      </header>
    );
  }
  // 扩展提供的有网址的条目：没有顶栏（网页占满内容区；拒绝嵌入时卡片上仍有「在浏览器中打开」，LinkView.tsx）。
  // 侧栏收起时由贴左边的悬浮按钮唤出（WebSidebarButton）。浏览器标签页的标题和图标照旧跟着它（上面的 effect）
  // 桌面版的窗口里它要有一条标题栏（拖窗口、给窗口按钮让地方）：只有展开按钮的一条顶栏，没有浮着的圆按钮（Sidebar.tsx）
  // 「全部文件」里的一个文件（图片、PDF、音视频的文件视图，别的文件的信息页）：一行顶栏，面包屑或标签条、焦点栏的视图的工具、···（FileBar.tsx；用户 2026-12-16）
  if (nav.current?.kind === 'file' && !tabGone(nav.current, ws)) return <FileTopbar slug={nav.current.slug} left={leftControls} tabbed={tabbed} sideBySide={sideBySide} pane={given} place={place} />;
  // 扩展的网页：单栏时没有顶栏（上面）；分屏时这一栏照样有一条（只有展开按钮、标签条），两条顶栏一样高
  if (entryKey && provided) return desktopFrame || mini || tabbed || sideBySide ? <header className={cls('topbar tb-web', place, tabbed && 'tb-tabbed', sideBySide && 'tb-split')}><div className="tb-left">{leftControls}{tabbed && <TabBar pane={given} />}</div></header> : null;
  if (!current || !report || report.kind !== 'folder') return <header className={cls('topbar', place, tabbed && 'tb-tabbed', sideBySide && 'tb-split')}><div className="tb-left">{leftControls}{tabbed && <TabBar pane={given} />}</div></header>;

  // 文件夹里的文档（docs/folders.md）：顶栏是它的名字（点它回到顶部）、收藏（3f：添加的文件夹里的文档都能收藏，旧版文档、单独打开的文件没有）和一个「更多」：
  // 历史版本（每一版是 .md 的原文，P3b），再是字体与布局这几项（P2c）
  const starred = report.format !== 'gallery-legacy' && Boolean(report.workspace && ws.folders[report.workspace] && !ws.folders[report.workspace].loose);
  // CSV、JSONL（DataBar.tsx）：查看器的工具在右边，统计在「更多」的底部；旧版 Gallery 文档也是（照设计稿，2b）
  const tools = givesTools(report);
  // 名字上停一会儿：全名和文件的完整路径，和标签上的一样（TabBar.tsx；用户 2026-12-28：“所有的都支持光标停在上面一会就出现那个路径的圆角矩形文字”）
  const filePath = filePathOf({ kind: 'document', slug: current }, ws);
  // 纯文本（MF-1：.txt、.log、JSON、YAML）：照原文显示；MF-3 起 .txt、.log 在页面上能改，MF-7 起 JSON 也能（树和文本），MF-8 起 YAML 也能（右边多大纲、语法错误两个按钮）；
  // 代码文件（code：脚本、源码、样式表、程序的配置）、LaTeX 的源文件（latex：.tex、.bib 等，右边多一个大纲）是同一页，页面上能改，有语法颜色
  const plainText = report.format === 'text' || report.format === 'json' || report.format === 'yaml' || report.format === 'latex' || report.format === 'code';
  const textEdits = plainText;
  const live = session.slug === current && session.connected;
  // 显示着的视图（A5：没有是文档视图）。挂着的会话是不是这一种视图的页面（ownBar）：换视图时新的一页在后台载入，离开的那一页还挂着、还在说话，
  // 它说的工具不画在这一种视图上（源码视图的页面说它的 face，文档视图不说：protocol.ts DataBar）。不是的时候先照这个视图上次的样子画
  // （DataBar.tsx rememberBar），源码视图没有记下的照每个文本页都有的查找、显示画（predictedBar）：按钮不等新的一页、不跟着消失再出现
  // （用户 2026-12-16：“我点了原文后，我发现右上角的查找和显示按钮的加载有延迟”）；先画的按下去，等新的一页连上再交给它（later）
  const face = nav.current?.kind === 'document' ? nav.current.face ?? null : null;
  const viewKey = tabKey({ kind: 'document', slug: current, ...(face ? { face } : {}) });
  const own = live && (session.bar?.face ?? null) === face;
  const ownBar = own ? session.bar ?? null : null;
  if (ownBar) rememberBar(viewKey, ownBar);
  const shownBar = own ? ownBar : rememberedBar(viewKey) ?? (face ? predictedBar() : null);
  const later = own ? undefined : () => waitForSession(state => state.connected && state.slug === current && (state.bar?.face ?? null) === face, 8000);
  // 纯文本只能看的时候：页面说的（超过 2 MB、不是 UTF-8、有一行太长、硬链接；JSON 的文本里有一行太长时树还能改），提示是页面说的原因
  const textLocked = plainText && (!textEdits || (live && Boolean(session.bar?.readOnly)));
  // 只能看的（普通网页、旧版 Gallery 文档，2b；超过 2 MB 的 Gallery 文档，2a；只能看的纯文本，MF-1、MF-3）：右上角一小块灰底的「只读」，没有编辑入口
  // 普通网页：2 MB 以内能原地改字，没有「只读」；超过 2 MB 页面说只读（bar 的 readOnly），照旧「只读」，提示是页面说的原因（和纯文本的 textLocked 一样看 readOnly）
  const webLocked = report.format === 'web-html' && !face && Boolean(ownBar?.readOnly);
  // Excel 工作簿（xlsx，docs/folders.md「Editing a workbook」）：能改，左上角是「已保存」；改不了的（有数字签名、设了修改密码、太大……）页面说原因，才是「只读」，
  // 没连上时先不放（和源码视图一样，免得「只读」出来又没了）。它的「只读」在左上角文件名的右边，和「已保存」同一处、同样的字和颜色（.session-badge.muted，提示里是原因），右上角不再放
  // （用户 2026-12-17 第 26 条）。有标签时面包屑那一栏让给标签条，「已保存」不显示（标签条上只有要留意的状态才有圆点），工作簿的「只读」
  // 就回到右上角，和别的只读文件一样（视觉检查 2026-12-17：不然有标签时工作簿一点只读的标记都没有）
  const workbook = report.format === 'xlsx';
  const workbookLocked = workbook && Boolean(ownBar?.readOnly);
  const readOnly = workbookLocked || webLocked || report.format === 'gallery-legacy' || textLocked || (report.format === 'gallery-html' && Boolean(report.large));
  const readOnlyTip = workbook ? ownBar?.readOnly ?? t('这个工作簿只能看，不能改') : report.format === 'gallery-legacy' ? t('旧版 Gallery 文档：迁移成单个 .html 后就能编辑') : report.format === 'gallery-html' ? t('超过 2 MB 的 Gallery 文档先只读打开：把内嵌的图片挪到旁边的 assets/ 就能编辑') : plainText ? (live && session.bar?.readOnly) || t('Gallery 现在只能看、不改这种文件') : (live && session.bar?.readOnly) || t('普通网页照原样显示，Gallery 不改它');
  const fav = ws.meta.favorites.includes(current);
  // 在外部编辑器中打开（MF-2）：添加的文件夹里的文档的那个文件，跟在「在文件夹中显示」后面；旧版 Gallery 文档（一个文件夹）、单独打开的文件没有，
  // Gallery 文档（含它里面整页打开的多维表格）也没有：用户 2026-12-13 说 Gallery 页面没必要有这个选项（Markdown、普通网页、CSV、JSONL、纯文本照旧）
  const external = starred && report.format !== 'gallery-html' ? [{ icon: 'filePen' as const, label: t('在外部编辑器中打开'), tip: externalEditorTip(report.format, report.rel ?? ''), onSelect: () => void openInExternalEditor(report.workspace!, report.rel ?? '') }] : [];
  // 转换为 ›（MF-18a）：添加的文件夹里能改的 Gallery 文档、Markdown、文本（只能看的、单独打开的文件没有），子菜单列出能转成的格式。
  // 工作簿留在原处，只能看的也能转成 CSV；大的、不是 UTF-8 的 CSV 还能转成 Excel（convertEntry 的 large）
  const convert = starred ? convertEntry(report.workspace!, fileOfEntry(current) ?? '', report.format, report.name ?? title, !workbook && (readOnly || Boolean(report.large) || (live && Boolean(session.bar?.readOnly)))) : null;
  const badge = steadyBadge;
  // 源码视图（A5，SourceFace.tsx、state/sourceView.ts；用户 2026-12-16）：从「更多 › 切换为源码视图」进去（Markdown、两种 HTML 是 source，CSV、JSONL 是 raw，
  // JSON 是它页面里的文本：jsonText），顶栏不放开关；在源码视图里顶栏才有「源码 ×」（点它回到进来之前的视图），右边是页面给的查找、显示，
  // 只读时加「只读」（Markdown 的源码能改，B3；CSV、JSONL 的 2 MB 以内能改，B4）
  const faces = facesOf(current, ws);
  // JSON 的树和文本（MF-7，页面说的 views：tree、text）：树是文档视图，文本是源码视图；不是 JSON 的页面 null
  const jsonText = shownBar?.views.some(view => view.id === 'tree') ? Boolean(shownBar.views.find(view => view.id === 'text')?.on) : null;
  // 原文降级（A6）：太大（超过 2 MB）、不是 UTF-8、太复杂读不动的 Markdown，文档页就是这一页原文（页面说 bar.fallback）：右边和源码视图一样
  // （查找、显示、大纲）加「只读」，没有「源码 ×」（没有文档视图可回），「更多」里没有「退出源码视图」
  const fell = report.format === 'markdown' && !face && Boolean(shownBar?.fallback);
  // A Markdown's source edits there (B3: up to 2 MB, not too costly to read, while no document view of it edits), a CSV's or JSONL's raw
  // lines too (B4: up to 2 MB, docs/folders.md「Editing the raw lines」): 「只读」 only where its page says it is read only (its bar's
  // readOnly, why in its tip), none while the page is not connected yet (no 只读 shown, then taken away). One rule for both
  const faceEdits = (one: TabFace | null) => (report.format === 'markdown' && one === 'source') || (one === 'raw' && (report.format === 'csv' || report.format === 'jsonl'));
  const sourceEdits = face !== null && faceEdits(face);
  // 顶栏的「源码 ×」：源码视图里；从文档视图往源码视图去、交接等了 150 ms 还没完时先放一个淡的（going，SourceFace.tsx useHanding）。
  // 不用等的（多数时候，几毫秒）不放：地址换了就是源码视图自己的那个，免得文档视图里闪一下。淡的那个放出来以后，交接完了、地址还没换过去的
  // 那一下也留着（goingSeen），不空一帧再出来按下的（视觉检查 2026-12-16 补拍时量到空过一帧）
  const goingHere = focused && going.slug === current && going.face ? going.face : null;
  if (!goingHere) goingSeen.current = null;
  else if (handing) goingSeen.current = goingHere;
  const goingShown = goingHere !== null && (handing || goingSeen.current === goingHere);
  const chip = fell ? null : face ? <SourceChip face={face} /> : jsonText ? <SourceChip face="text" /> : goingShown ? <SourceChip face={goingHere!} going /> : null;
  const sourceTip = ownBar?.readOnly || (fell ? t('这里照原样显示文件，只能看和复制；要改，用别的程序打开它') : t('这里照原样显示文件，只能看和复制；要改，回到文档视图'));
  const sourceLocked = fell || (face !== null && (!sourceEdits || Boolean(ownBar?.readOnly)));
  // 「更多 › 切换为源码视图」（有源码视图的格式、JSON 的树），在源码视图里同一处是「退出源码视图」；提示说那里能不能改
  const sourceTipOf = report.format === 'json' ? t('照原样显示文件的文本，可以直接改') : faces.includes('raw') ? t('照原样显示文件的每一行；2 MB 以内的文件可以直接改') : faceEdits('source') ? t('照原样显示文件的源码，可以直接改') : t('照原样显示这个文件的 HTML，只能看');
  const handingNow = () => docSessionsStore.get().handing !== null;
  // 交接着的时候（B2）点不了：和以前顶栏开关淡下去一样（点「更多」的那一刻看）
  const toSource = () => ({ icon: 'tCode' as const, label: t('切换为源码视图'), tip: sourceTipOf, disabled: handingNow(), onSelect: () => void enterSource() });
  const fromSource = () => ({ icon: 'tCode' as const, label: t('退出源码视图'), tip: pairedSourcePane() ? t('关闭源码栏，回到原来的视图') : t('回到进源码视图之前的那个视图'), disabled: handingNow() && !pairedSourcePane(), onSelect: () => void leaveSource() });
  // 它的名字：文档往下滚过了就平滑回到顶部
  const clickCurrent = () => { if (live && can('scroll-top', session)) void command('scroll-top'); };
  // 普通网页的 <title>（hi-title，docs/folders.md「The page's title」）：页面说能改（bar 的 title，服务的标题查询答的）才有「修改网页标题」；
  // 框里是面包屑上的字（压缩过空白），按 Enter 交给页面写（retitle：文件里 <title> 原样的字当 before，只换读者改的那一处），没变不写
  const titleEdits = report.format === 'web-html' && !face && live && Boolean(ownBar?.title?.editable) && can('retitle', session);
  // 回车就收框（hi-title 的视觉检查：原来等页面再查一次标题、再写进文件两次往返才收，接近 1 秒看着像回车没起作用），面包屑和浏览器标签页上马上是新字
  // （框里的字和面包屑同一个位置，不挪）；页面没写成时底部说原因，框带着读者的字重开，光标在读者打字的地方，Esc 放弃。删空了、没改：不写
  const opened = renamingWeb && report.format === 'web-html' && !face ? webRename : null;
  const webRenaming = Boolean(opened) && (!tabbed || Boolean(opened?.float));
  const retitle = (value: string, _base: string, at: [number, number] | null) => {
    const slug = current;
    if (!opened) return;
    const words = foldWords(value);
    if (!words || words === opened.from) return;
    setPendingTitle({ slug, words });
    void (given ? bindPane(given).command : command)('retitle', { value, from: opened.from }, 30000).then(reply => {
      const settled = (now: { slug: string; words: string } | null) => (now?.slug === slug && now.words === words ? null : now);
      if (reply.ok) { setPendingTitle(settled); return; }
      toast(reply.message ?? t('标题没有改'), { tone: 'error' });
      // 已经换了文档，或另一个框开着：不重开
      if (currentRef.current !== slug || renamingNow()) { setPendingTitle(settled); return; }
      // 新字拿掉、框重开在同一次画里（框的字是这一次的：改名框只在开的时候读 title，所以先把它们一起交给 React 再开）
      flushSync(() => {
        setPendingTitle(settled);
        setWebRename({ ...opened, words: value, selection: at ?? [value.length, value.length], float: opened.float ? floatAt() ?? opened.float : null });
        startRename(webTitleKey(slug), 'title');
      });
    });
  };
  const webRenameBox = opened ? <RenameInput title={opened.words} selection={opened.selection} label={t('网页标题')} onSave={retitle} /> : null;
  const startRetitle = () => {
    const crumb = header?.querySelector<HTMLElement>('.crumb[data-current]');
    const float = tabbed ? floatAt() : null;
    if (tabbed && !float) return;
    // 框的字和位置与开框同一次画（菜单可能在 React 的事件以外叫它：分开的两次更新里框会先拿到上一次的字）
    flushSync(() => {
      setWebRename({ from: title, words: title, width: Math.max(220, crumb ? Math.ceil(crumb.getBoundingClientRect().width) : 0), float });
      startRename(webTitleKey(current), 'title');
    });
  };

  // 整页打开的多维表格（用户 2026-12-13：“应该直接把多维表格的顶栏，替换掉编辑区的顶栏，然后也是全宽，原本的顶栏的那些按钮或显示什么的完全可以全部去掉”）：
  // 页面说它的一个多维表格盖住了整页（session.full）时，顶栏让出来：面包屑、保存状态、批注、收藏、更多都不画，报告区从主区的最上面开始，
  // 多维表格自己的头（视图的选项卡，右边筛选、排序、搜索、退出整页、视图设置；左边原来回到文档的箭头 2026-12-17 去掉了，和退出整页重复）就是这一条。只留侧栏收起时的展开按钮，
  // 浮在框的左上角原处（不占地方，指针只落在按钮上），页面的头从它右边开始（useFullRoom）
  if (live && session.full && session.databases?.some(one => one.key === session.full)) {
    // 有标签时顶栏不让出来（不然没地方切回别的标签）：照常一行在框的上面，左边是标签条，右边空着（多维表格自己的头在框里，在它下面）
    if (tabbed) return <header className={cls('topbar tb-tabs-full tb-tabbed', place, sideBySide && 'tb-split')}><div className="tb-left">{leftControls}<TabBar pane={given} status={badge} /></div></header>;
    // 桌面版：展开按钮在 tb-left 里（和平常的顶栏一样，useFullRoom 按这个算），窗口按钮左边一小块拖窗口（分屏时只在右边那一栏：end）
    if (desktopFrame) return <header className={cls('topbar tb-full', place)}><div className="tb-left">{leftControls}</div>{end && <div className="tb-drag" />}</header>;
    return <header className={cls('topbar tb-full', place)}>{leftControls}</header>;
  }

  return (
    <header ref={foldRef} className={cls('topbar', place, scrolled && 'scrolled', tabbed && 'tb-tabbed', sideBySide && 'tb-split')}>
      <div className="tb-left">
        {leftControls}
        {tabbed ? <TabBar pane={given} status={badge} onCurrent={clickCurrent} /> : <><div className="crumbs">
          <span className="crumb-wrap">
            {webRenaming && opened ? (
              <span className="crumb crumb-rename crumb-rename-grow" data-current style={{ minWidth: opened.width }}>{webRenameBox}</span>
            ) : (
              <button className="crumb" data-current onClick={clickCurrent} {...nameTip(title, filePath)}>
                <span className="t" data-tip-cut={filePath ? undefined : ''}>{title}</span>
              </button>
            )}
          </span>
        </div>
        {workbookLocked && !face ? <span className="session-badge muted" data-readonly="" data-tip={readOnlyTip}>{t('只读')}</span>
          : badge && <span key={badge.text} className={cls('session-badge', badge.tone)}>{badge.text}</span>}</>}
      </div>
      {/* 有标签时：框浮在标签条上，从活动标签的字的起点往右长，盖住右边的标签、不推它们，活动标签的宽和字不变（topbar.css .tab-title-float） */}
      {tabbed && webRenaming && opened?.float && (
        <span className="tab-title-float" style={{ left: opened.float.left, top: opened.float.top, height: opened.float.height, minWidth: opened.float.minWidth, maxWidth: opened.float.maxWidth }}>{webRenameBox}</span>
      )}
      <div className="tb-right">
        {face || fell ? <DataTools bar={shownBar ?? NO_BAR} label={t('源码')} extra={chip} later={later} /> : <>
          {tools && (shownBar || chip) && <DataTools bar={shownBar ?? NO_BAR} extra={chip} later={later} />}
          {report.format === 'web-html' && (shownBar || chip) && <DataTools bar={shownBar ?? NO_BAR} label={t('预览')} extra={chip} later={later} />}
          {!tools && report.format !== 'web-html' && chip && <DataTools bar={NO_BAR} label={t('视图')} extra={chip} />}
        </>}
        {(sourceLocked || (!face && readOnly && !(workbook && !tabbed))) && <span className="tb-readonly" data-tip={face || fell ? sourceTip : readOnlyTip}><Icon name="eye" />{t('只读')}</span>}
        {/* 「N 个引用」（0.5.2 双链）：添加的文件夹里的文档（能收藏的那些：单独打开的文件、旧版工作区的文档没有），所有格式 */}
        {starred && <BacklinksButton of={{ folder: report.workspace!, slug: current }} />}
        <AnnotateButton />
        <ExtensionSlot name="topbar-end" active={focused} />
        {starred && <button className={cls('icon-btn', fav && 'on')} data-tip={fav ? t('取消收藏') : t('收藏')} aria-label={t('收藏')} aria-pressed={fav} onClick={() => toggleFavorite(current)}>
          <Icon name={fav ? 'starFill' : 'star'} />
        </button>}
        <button
          className={cls('icon-btn', moreOpen && 'menu-open')}
          data-tip={t('更多操作')}
          aria-label={t('操作')}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={e => {
            // 分屏时这一栏窄到放不下（useToolFold，每栏一条顶栏）：页面的工具收进了这里，排在最上面一组，点了照在顶栏上点一样（菜单、卡片开在「···」下面）
            const folded = e.currentTarget.closest('.topbar')?.hasAttribute('data-fold') ? foldedToolEntries(shownBar, e.currentTarget, later) : [];
            const gallery = report.format === 'gallery-html';
            const documentView = gallery || report.format === 'markdown';
            const copyContent = [{ icon: 'copy' as const, label: t('复制内容'), tip: t('文件原样的全部内容，1 MB 以内'), onSelect: () => copyAllSource(current, savedFirst) }];
            const paths = report.workspace ? pathEntries(report.workspace, report.rel ?? '', {
              gallery: documentView && !face && !fell,
              what: report.format === 'gallery-legacy' ? t('这个文件夹在电脑上的位置') : undefined,
            }) : null;
            // 这篇的说明（0.5.2，features/report/DocNotice.tsx：原来是顶栏下面常驻的一行）：单独打开的文件「添加所在的文件夹」（被挡没被挡都有，提示是那个文件夹），
            // 侧栏因为「显示的格式」不列它时「文件夹设置…」，都跟在「在文件夹中显示」后面；为什么（旁边的文件没显示、侧栏不列它的原因）在最底下，文件信息的下面
            const button = e.currentTarget;
            const state = fileStateOf(report, ws, Boolean(report.workspace && allFilesOf(treeStore.get(), report.workspace)));
            const place: MenuEntry[] = [
              ...(state.looseRoot ? [{ icon: 'folderInput' as const, label: t('添加所在的文件夹'), tip: state.looseRoot, onSelect: () => void addLooseFolder(state.looseRoot!) }] : []),
              ...(state.settings ? [{ icon: 'settings' as const, label: t('文件夹设置…'), tip: t('排除的路径、远程图片、允许联网、显示的格式'), onSelect: () => openFolderSettings(button, state.settings!, 'unlisted-folder-settings') }] : []),
            ];
            const stateFoot: MenuEntry[] = state.said ? [{ kind: 'foot', content: <FileStateLine said={state.said} /> }] : [];
            const openMore = (groups: MoreGroups) => openMenu(button, moreEntries(paths, { ...groups, open: [...place, ...(groups.open ?? [])], facts: [...(groups.facts ?? []), ...stateFoot] }, folded), { placement: 'bottom-end', ownerKey: moreKey });
            const history = { icon: 'history' as const, label: t('历史版本'), tip: t('这份文档以前的样子，可以恢复到其中一版'), onSelect: () => openHistory(current) };
            // 隔离预览：文档自己的脚本在 Gallery 的页面上不运行（docs/render.md「The trusted page」），这里整篇在沙盒里只读显示、脚本照常运行。
            // 只在有用的时候出现（用户 2026-12-13：“我都直接打开了，为什么还要点隔离预览……只有在特定场景才有”）：文档里有 Gallery 不运行的脚本、行内事件或 javascript: 链接
            // （页面上出“这段脚本在 Gallery 里不运行”那类提示的时候）；这是服务端的判断，页面读到了告诉工作台（session.unrun）
            const isolated = { icon: 'frame' as const, label: t('隔离预览'), tip: t('整篇在沙盒里只读显示，文档自己的脚本在那里运行'), onSelect: () => openIsolatedPreview(current) };
            const isolatedWhenUseful = live && session.unrun ? [isolated] : [];
            // 复制引用给 Agent（文本页：纯文本、代码、源码和原文视图都是同一个文本页，页面说它回答 copy-ref）：选中的几行连同路径、行号和版本，放进剪贴板（docs/folders.md「Copying a reference」）。
            // JSON 显示着树的时候没有选区可引用（树的行有自己的右键菜单），这一项不放
            const reference = own && can('copy-ref', session) && !session.bar?.views.some(view => view.id === 'tree' && view.on) ? [{ icon: 'copy' as const, label: t('复制引用给 Agent'), tip: t('选中的几行连同路径和行号，贴给 Agent'), kbd: kbd('Ctrl+Alt+C'), onSelect: () => copyTextReference(current) }] : [];
            const facts: MoreGroups['facts'] = ownBar?.facts?.length ? [{ kind: 'foot', content: <DataFacts /> }] : [];
            // 源码和原文均按文件字节复制、另存。原文降级没有文档视图可回，JSON 的文本和树在同一页。
            if (face || fell || jsonText) {
              openMore({
                copy: [{ icon: 'copy', label: t('复制内容'), tip: t('文件原样的全部内容，1 MB 以内'), onSelect: () => copyAllSource(current) }],
                reference,
                view: fell ? [] : [history],
                open: external,
                transfer: [...(fell ? [] : [fromSource(), ...sideFaceEntries()]), { icon: 'download', label: t('保存一份副本…'), tip: t('把文件原样另存一份'), onSelect: () => saveSourceCopy(current, report.name ?? title) }],
                facts,
              });
              return;
            }
            // 「在右侧打开源码」是「切换为源码视图」的另一面。多标签只有原位切换。
            const beside = sideFaceEntries();
            const viewSource = !faces.length ? beside : beside.length === 1
              ? [{ ...toSource(), alternate: beside[0] }] : [toSource(), ...beside];
            const transfer = convert ? [convert] : [];
            if (report.format === 'web-html') {
              // 普通网页的标题和重载仍由本栏的页面处理。
              const retitleEntry = titleEdits ? [{ icon: 'rename' as const, label: t('修改网页标题'), tip: t('浏览器标签页上显示的网页名字'), onSelect: startRetitle }] : [];
              const reloadEntry = { icon: 'restore' as const, label: t('重新载入网页'), tip: t('让网页重新运行一遍，脚本画的内容跟上文件'), disabled: !live, onSelect: () => void (given ? bindPane(given).command : command)('data-tool', { tool: 'reload' }) };
              openMore({ copy: copyContent, view: [history], open: external, extra: [...viewSource, ...retitleEntry, reloadEntry] });
              return;
            }
            if (plainText) {
              // JSON 显示着树（0.5.2）：「复制路径」正下方「展开层级 ›」（JsonLevels.tsx），页面说着树的层级（bar.levels）时才有
              const levels = own && jsonText === false && ownBar?.levels && can('json-level', session)
                ? [jsonLevelsEntry(paneSession, given ? bindPane(given).command : command)] : [];
              openMore({ copy: copyContent, afterPath: levels, reference, view: textEdits ? [history] : [], open: external, transfer: [...(live && jsonText === false ? [toSource()] : []), ...transfer], facts });
              return;
            }
            if (report.format === 'gallery-legacy') {
              openMore({
                copy: [{ icon: 'copy', label: t('复制给 Agent 的话'), tip: t('让 Agent 把它迁移成单个 .html，迁移后就能编辑'), onSelect: () => copyMigrationAsk(report.workspace!, report.rel ?? '') }],
                extra: isolatedWhenUseful,
              });
              return;
            }
            if (workbook) {
              openMore({
                copy: [{ icon: 'copy', label: t('复制内容'), tip: t('复制当前工作表'), disabled: !live || !can('data-tool', session),
                  onSelect: () => copyPageContent(current, pane) }],
                // 改过的工作簿，改之前的那一份 Gallery 留着（页面说有没有）：放在它旁边，名字后面加「改之前」，不碰正在用的
                transfer: [...(ownBar?.original ? [{ icon: 'download', label: t('另存一份改之前的…'), tip: t('最近那一天第一次改它之前的样子，放在它旁边'), onSelect: () => keepWorkbookOriginal(current, pane) }] : []), ...transfer],
                open: external, facts,
              });
              return;
            }
            if (report.format === 'csv' || report.format === 'jsonl') {
              openMore({ copy: copyContent, view: [history], open: external, transfer: [...viewSource, ...transfer], facts });
              return;
            }
            // 复制为富文本（commands.ts copyPageRich）：整页带格式和图片，粘贴到飞书、微信、Word、邮件；只有 Gallery 文档和 Markdown 有（服务器转换它们的源文件）
            const rich = { icon: 'copy' as const, label: t('复制为富文本'), tip: t('带格式和图片，可以粘贴到飞书、微信、Word、邮件'), onSelect: () => copyPageRich(current) };
            openMore({
              copy: [{ icon: 'copy', label: t('复制页面内容'), tip: t('Markdown 格式'), onSelect: () => copyPageContent(current), alternate: rich }],
              view: [{ icon: 'present', label: t('演示视图'), tip: t('全屏放映，可用激光笔和画笔'), onSelect: () => openPresentation(current) }, history],
              open: [...external, ...viewSource],
              transfer: [{ icon: 'exportOut', label: t('导出'), tip: t('PDF、HTML、Markdown、Word'), onSelect: () => openExport(current) }, ...transfer],
              extra: isolatedWhenUseful,
              layout: [
                { key: 'look', icon: 'textFormat' as const, label: t('字体与布局'), submenu: () => <LookCard slug={current} />, submenuClass: 'look-menu' },
                { kind: 'switch' as const, key: 'outline', icon: 'outline' as const, label: t('目录'), tip: t('在页面右侧显示标题目录，点击标题跳到那里'), value: () => outlineOpen(current), onChange: (on: boolean) => setOutlineOpen(current, on) },
                fullWidthEntry(current),
                ...(!holdsWideTables() ? [] : [wideTablesEntry(current)]),
                // 宽多维表格：宽表格下面，和 Gallery 文档栏里的一样（look.databases）；页面里没有直接在正文里的多维表格时不放，Markdown 没有多维表格
                ...(gallery && holdsWideDatabases() ? [wideDatabasesEntry(current)] : []),
              ],
              facts: report.workspace && report.rel ? [{ kind: 'foot', content: <DocFacts slug={current} id={report.workspace} rel={report.rel} format={report.format} /> }] : [],
            });
          }}
        >
          <Icon name="moreLg" />
        </button>
      </div>
    </header>
  );
}

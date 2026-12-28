import { projectItem } from "../../../../shared/workspace-address.mjs";
import { goBackTo, placeIn } from "../../../../shared/reading-place.mjs";
import { keepLeft, leaveShown, shownBefore, shownByVite } from "../../../../shared/kept-view.mjs";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Icon } from '../../components/Icon';
import { Topbar } from '../topbar/Topbar';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { hideToast, setToastRoom, toast, toastShown } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { connectFrame, type SessionConnection, type SessionSnapshot } from '../../session/connection';
import { downloadWords, left } from '../../session/guard';
import type { Notice, Unsaved } from '../../session/protocol';
import { attachSession, can, detachSession, sessionStore } from '../../session/sessionStore';
import { paneConnection, paneStore } from '../../session/panes';
import { extensionEntry, extensionUnreadable, navStore, openDraftPlace, openPage, openReport, pageKey, stepWithin, tabGone, type Current } from '../../state/navigation';
import { DEFAULT_RATIO, DIVIDER, clampRatio, foldsAt, otherSlot, paneWidths, splitStore, warmBudget, type PaneId, type SplitState } from '../../state/split';
import { closeSide, focusPane, focusSide, keysTo, swapSides } from '../../state/splitNav';
import { focusFree } from '../../session/frames';
import { RECALL_FOR, caretIn, leftPage, recall, type LeftView } from '../../state/recall';
import { keyEntry, keyFace, tabKey, tabsStore, type TabFace } from '../../state/tabs';
import { fileOfKey, takeHand, type Hand } from '../../state/doc-sessions';
import { titleOf } from '../../state/updates';
import { showFace } from '../../state/sourceView';
import { desktopWindow } from '../../state/tabOpen';
import { toggleSidebar } from '../../state/sidebar';
import { openSettings } from '../../state/settings';
import { isDarkState, themeStore } from '../../state/theme';
import { firstPage, pageOf, pageTitle, refreshWorkspace, reportTitle, workspaceStore, type WorkspaceState } from '../../workspace/store';
import { copyFolderPath, openInExternalEditor, revealFolderPath, revealSubpage } from '../../workspace/commands';
import { migrationStore } from '../../state/migration';
import { OldLine, OldNote, oldPlaces, showsNote } from '../migration/MigrationSidebar';
import { openQuickOpen, openQuickOpenToSide, openSearch } from '../search/SearchModal';
import { DocumentStart } from './DocumentStart';
import { newOrAddFolder } from '../sidebar/FolderForm';
import { openFolderSettingsFor } from '../sidebar/FolderSettings';
import { offerAnnotations, pressAnnotate } from '../annotate/annotate';
import { askNetConsent } from '../preferences/netConsent';
import { watchCards } from './cards';
import { watchBand } from './band';
import { LinkFrames } from '../link/LinkView';
import { DocNotice } from './DocNotice';
import './report.css';
import './split.css';
import { t } from '../../../../shared/i18n/index.mjs';
import { FileView } from '../preview/FileView';
import { TabMissing } from './TabMissing';
import { editHere, splitRoleFor, watchSplitRoles } from '../../state/splitHand';
import { holdPresser } from '../../state/ahead';
import { keepFor, overRoom, roomNow } from './keep';
import { OPENED } from '../../../../shared/session.mjs';
import { earlyPage } from '../../early/taken';

// 同一个文件的两种视图并排时，焦点栏写、另一栏跟着（分屏 split-live，state/splitHand.ts）
watchSplitRoles();

/**
 * 报告区：报告页是一个完整的 HTML 文档，放在 iframe 里（文档隔离；普通同源 iframe 不承担安全隔离）。
 * 报告内部的块菜单、选区、格式条都留在报告页里，工作台只通过会话协议交换少量状态。
 * 自定义页也在这里显示，和文档一样换页、重新显示（src/editor/page/custom-page.mjs 是它那一边的会话）：
 * 下面按“页面的键”管 iframe，文档是它的条目 ~fp-<文件夹 id>/<文件 id>，自定义页是 @<slug>（会话里它也这样称呼自己）。
 * 文件夹里的文档的页面由那个文件夹的运行时给出（同一个服务，路径前缀 /~fp-<文件夹 id>/）。
 */

/**
 * 文档页的地址（预览页，带页内编辑器）：/~fp-<文件夹 id>/generated/<文件 id>.html；源码、原文视图（键带 ?view=，A5）再接 ?view=<face>；
 * 自定义页（@<slug>）是 /pages/<slug>；别的键没有页面
 */
export const previewUrl = (key: string) => {
  if (key.startsWith('@')) return `/pages/${encodeURIComponent(key.slice(1))}`;
  const owner = projectItem(keyEntry(key));
  const face = keyFace(key);
  return owner ? `${owner.base}/generated/${encodeURIComponent(owner.slug)}.html${face ? `?view=${face}` : ''}` : 'about:blank';
};
/** 是不是自定义页的键 */
const isPageKey = (key: string) => key.startsWith('@');

/**
 * 换视图交接后（B2，state/doc-sessions.ts）载入的那一页的地址：交接说只读（read）时，文档视图载入只读的文档页（?hold=<离开的视图>&why=<原因>，
 * 服务照 frozenPage 的管线拼，顶上一行说明、「回到 … 写进去」）；源码、原文视图地址不变，只读由页面照 iframe 的 data-hand 定
 */
const handedUrl = (key: string, hand: Hand | null) => {
  const url = previewUrl(key);
  return hand?.grant === 'read' && !keyFace(key) && url !== 'about:blank' ? `${url}?hold=${encodeURIComponent(hand.from)}&why=${encodeURIComponent(hand.why ?? 'version')}` : url;
};

/**
 * 焦点在报告里时，请报告页转给工作台的快捷键（报告页自己用到的，比如正文里的 Ctrl+K，不转）。
 * 批注键和焦点在工作台时一样（shortcuts.ts）：页面能批注才算数，自定义页没有批注，按了什么也不说
 */
const KEYS: Record<string, () => void> = {
  'Mod+,': () => openSettings(),
  'Mod+\\': toggleSidebar,
  'Mod+K': openSearch,
  'Mod+Alt+M': () => { if (can('annotate', sessionStore.get())) pressAnnotate(); },
};
/**
 * 分屏的键：Ctrl/⌘+Shift+\ 向右分屏（分屏 SV5：美式键盘上 Shift 按着时页面读到的键是 |，两种写法都登记），桌面版、浏览器版都转（不是浏览器的键）。
 * 桌面版的窗口才转的：Ctrl/⌘+P 快速打开（A8；浏览器里它是浏览器的打印，不转）；分屏时再加 Ctrl/⌘+1、Ctrl/⌘+2 聚焦左侧、右侧（浏览器里它们换浏览器的标签页，不转，
 * 用户 2026-12-17 第 46 条；不分屏时也不转，免得以后页面里的快捷键被吞：进出分屏时 keysToTell 再告诉每个页面一次）。
 * 桌面版的菜单先拿这些键，焦点在页面里时这是外壳没拿到时的后备
 */
const desktopKeys = (): Record<string, () => void> => ({
  'Mod+Shift+\\': openQuickOpenToSide,
  'Mod+Shift+|': openQuickOpenToSide,
  ...(desktopWindow() ? { 'Mod+P': openQuickOpen } : {}),
  ...(desktopWindow() && splitStore.get().other ? { 'Mod+1': () => { focusSide('left'); }, 'Mod+2': () => { focusSide('right'); } } : {}),
});
/**
 * 告诉页面转哪些快捷键（keys 命令）：工作台的、分屏和桌面版的，和 tabs（页面里按着 Ctrl、⌘ 或中键点的链接请工作台开这个窗口的新标签，按着 Alt 的开到右侧；
 * 0.5.2 双链起浏览器版也说：桌面版和浏览器版一样开应用内的标签）
 */
const keysToTell = () => ({ keys: [...Object.keys(KEYS), ...Object.keys(desktopKeys())], tabs: true });
/** 页面转来的这个键不改焦点栏（聚焦左侧、右侧：哪一栏发来的都一样，它们自己选栏） */
const FOCUS_KEYS = new Set(['Mod+1', 'Mod+2']);

export function ReportView() {
  const ws = useStore(workspaceStore);
  const { current } = useStore(navStore);
  // 标签有几个（TB7：两个以上时找不到的留着，tabGone）
  useStore(tabsStore, state => state.tabs.length);
  const split = useStore(splitStore);

  // 读文档列表：只要几十毫秒，0.3 秒还没好才淡出这句（base.css .wait），平常每次重新载入都不闪一下
  // 还没有可显示的（读文档列表、没连上、还没有文档）：顶栏在报告区上面（不在哪一栏里，是焦点栏的：features/topbar/barPane.ts），和分屏之前一样
  if (ws.status === 'loading') return <><Topbar /><div className="report-state wait"><p className="muted">{t('正在读取文档…')}</p></div></>;
  if (ws.status === 'offline') {
    return (
      <><Topbar /><div className="report-state">
        <h2>{t('没有连上本地服务')}</h2>
        <p>{ws.message}</p>
        <div className="report-state-actions">
          <button className="dialog-btn primary" onClick={() => void refreshWorkspace()}><Icon name="restore" /><span>{t('重试')}</span></button>
        </div>
      </div></>
    );
  }
  if (!split.other && !paneShows(current, ws)) {
    // 区分还没有文档和没有打开文档。分屏时另一栏照常显示，不走这里。
    return <><Topbar /><DocumentStart ws={ws} empty={<EmptyWorkspace />} /></>;
  }
  // 报告区（分屏 SV3）：一栏或两栏，一直是同一个 .report-panes，只有一栏时也是，进出分屏不重建，栏里的 iframe 不挪父节点
  return <ReportPanes current={current} split={split} />;
}

/** 这个目标在一栏里显示得出东西：信息页、找不到的标签（TabMissing）、文档、自定义页、扩展的网页 */
function paneShows(target: Current | null, ws: WorkspaceState) {
  if (!target) return false;
  if (target.kind === 'file' || tabGone(target, ws)) return true;
  if (target.kind === 'document') return Boolean(ws.reports[target.slug]);
  if (target.kind === 'page') return Boolean(pageOf(target.slug, ws));
  return Boolean(extensionEntry(target.slug, ws)?.entry.url || extensionUnreadable(target.slug, ws));
}

/**
 * 两栏（分屏 SV3，docs/workbench.md「Split view」）：.report-panes 横排，里面是槽 a、b 的 PaneView（.report-pane[data-pane]）和中间的分隔线。
 * - 槽是固定的：React 的 key 就是槽号，顺序一直是 a、分隔线、b（新加的插在旁边，已有的不挪：挪动 iframe 会让它重新载入）；左右由 CSS order 定，
 *   交换两侧不挪 DOM。单栏时只有焦点栏那一个槽（一直是同一个元素）。
 * - 焦点栏的目标是 navStore.current，另一栏的是 splitStore.other.target；换焦点时两个槽的目标都不变（state/splitNav.ts focusPane），页面不重载。
 * - 宽度：左栏占「宽去掉分隔线」的 ratio（夹在每栏至少 PANE_MIN 以内，clampRatio），用百分比写，窗口变宽变窄时不等量；报告区不到
 *   2 × PANE_MIN + DIVIDER 时折叠（splitStore.folded）：只显示焦点栏，另一栏还活着（position absolute、visibility hidden、inert，宽度是折叠前的像素宽，
 *   页面不重排，正文的位置和草稿都在），放宽以后回来。
 * - 焦点跟着走：在哪一栏里按下、焦点进了哪一栏（工作台自己的元素，或焦点进了 iframe：focusin，跨源的网页看顶层窗口 blur 以后的 activeElement），
 *   哪一栏就是焦点栏；页面里的按下、聚焦由每栏的控制器听（createFrames 的 focusHere）。单栏时 focusPane 什么也不做
 */
function ReportPanes({ current, split }: { current: Current | null; split: SplitState }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(Number.NaN);
  /** 没折叠时每个槽的像素宽（折叠时另一栏照它） */
  const widths = useRef<Partial<Record<PaneId, number>>>({});
  const two = split.other !== null;
  const folded = two && foldsAt(width);

  useLayoutEffect(() => {
    const node = ref.current!;
    const measure = () => setWidth(node.getBoundingClientRect().width);
    measure();
    const sized = new ResizeObserver(measure);
    sized.observe(node);
    return () => sized.disconnect();
  }, []);
  // 折叠写进分屏的状态（别处要知道另一栏看不见：标签条、快捷键）；单栏时总是不折叠
  useLayoutEffect(() => {
    splitStore.set(state => (state.folded === (state.other !== null && folded) ? state : { ...state, folded: state.other !== null && folded }));
  }, [folded, two]);

  // 焦点跟着走（工作台这一边的：栏里工作台自己的元素上按下、聚焦，焦点进了某一栏的 iframe）
  useEffect(() => {
    const node = ref.current!;
    const paneOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('.report-pane[data-pane]')?.dataset.pane : undefined);
    const take = (target: EventTarget | null) => {
      const pane = paneOf(target);
      if (pane === 'a' || pane === 'b') focusPane(pane);
    };
    const inBar = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('.report-pane > header.topbar'));
    const onDown = (event: PointerEvent) => {
      take(event.target);
      // 有些工具按下时阻止默认聚焦，避免键盘留在旧栏的编辑器里。
      if (inBar(event.target) && document.activeElement?.localName === 'iframe') keysTo(splitStore.get().focus);
    };
    // 键盘和无障碍操作可以没有 pointerdown。只响应顶栏里的主动操作，纯粹归还焦点不改栏。
    const onBarAction = (event: Event) => {
      if (inBar(event.target)) take(event.target);
    };
    const onBarKey = (event: KeyboardEvent) => {
      if (['Enter', ' ', 'ArrowDown', 'Delete', 'ContextMenu'].includes(event.key)) onBarAction(event);
    };
    // 每栏一条顶栏（第 88 条）：顶栏上的按钮拿到焦点不算换栏。按下已经换过了（上面的 pointerdown），这里要躲开的是菜单、卡片关上时
    // 焦点回到开它的按钮：「···」› 在右侧打开源码，焦点刚到右栏，菜单一关焦点回到左栏顶栏的「···」，焦点又被拉回左栏
    const onFocusIn = (event: FocusEvent) => {
      if (inBar(event.target)) return;
      take(event.target);
    };
    // 焦点进了另一个源的网页（听不到它里面的按下）：顶层窗口失去焦点，下一帧看焦点落在哪个 iframe 上
    let frame = 0;
    const onBlur = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const held = document.activeElement;
        if (held?.localName === 'iframe' && node.contains(held)) take(held);
      });
    };
    node.addEventListener('pointerdown', onDown, true);
    node.addEventListener('keydown', onBarKey, true);
    node.addEventListener('click', onBarAction, true);
    node.addEventListener('contextmenu', onBarAction, true);
    node.addEventListener('focusin', onFocusIn);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener('pointerdown', onDown, true);
      node.removeEventListener('keydown', onBarKey, true);
      node.removeEventListener('click', onBarAction, true);
      node.removeEventListener('contextmenu', onBarAction, true);
      node.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const ratio = clampRatio(split.ratio, width);
  const leftSlot = split.left;
  // 记下没折叠时每个槽的宽（照量到的宽算，不读 DOM：窗口已经变窄、还没量到的那一次画，算的还是变窄之前的）：折叠时另一栏照它，页面不重排
  const sizes = two && !folded ? paneWidths(split.ratio, width) : null;
  if (sizes) widths.current = { [leftSlot]: sizes.left, [otherSlot(leftSlot)]: sizes.right };
  // 每个槽的样子：单栏撑满（CSS 的）；两栏左栏按比例、右栏占余下的；折叠时焦点栏撑满，另一栏藏起来、保持折叠前的宽
  const placeOf = (pane: PaneId): { style?: CSSProperties; hidden: boolean } => {
    if (!two) return { hidden: false };
    const side = pane === leftSlot ? 0 : 2;
    if (folded) {
      if (pane === split.focus) return { style: { order: 0, flex: '1 1 0%' }, hidden: false };
      const kept = widths.current[pane];
      return { style: { order: side, position: 'absolute', top: 0, bottom: 0, left: 0, width: kept ? `${kept}px` : '50%', visibility: 'hidden' }, hidden: true };
    }
    return { style: pane === leftSlot ? { order: 0, flex: `0 0 calc((100% - ${DIVIDER}px) * ${ratio})` } : { order: 2, flex: '1 1 0%' }, hidden: false };
  };

  const targetOf = (pane: PaneId): Current | null => (pane === split.focus ? current : split.other?.pane === pane ? split.other.target : null);
  const shownHere = (pane: PaneId) => pane === split.focus || split.other?.pane === pane;
  return (
    <div ref={ref} className={cls('report-panes', two && 'split', folded && 'folded')}>
      {shownHere('a') ? <PaneView key="a" pane="a" target={targetOf('a')} focused={split.focus === 'a'} {...placeOf('a')} /> : null}
      {two && !folded ? <SplitDivider key="divider" panes={ref} /> : null}
      {shownHere('b') ? <PaneView key="b" pane="b" target={targetOf('b')} focused={split.focus === 'b'} {...placeOf('b')} /> : null}
    </div>
  );
}

/**
 * 一栏（.report-pane[data-pane]，竖排）：照它的目标显示，和分屏之前的报告区一样，位置固定（换过来时不重建，显示着的页回答了 prepare-close 才移除）：
 * 最上面是这一栏的顶栏（用户 2026-12-18 第 88 条：“左右分屏的时候就是把顶栏也左右分屏了，也就是两个独立的顶栏”；单栏时也画在这里，样子和以前一样：
 * features/topbar/Topbar.tsx、barPane.ts），然后是首页顶上的迁移小卡片，信息页（FileInfo）或找不到的标签（TabMissing），
 * 页面的报告区（ReportFrame），网页（LinkFrames）。文档的两种说明（侧栏不列它、单独打开时旁边的文件被挡住）不占行：第一次显示时在这一栏底部短暂说一次
 * （DocNotice.tsx，0.5.2 起；原来是顶栏下面常驻的一行），之后在顶栏「···」底部查得到。hidden：折叠时看不见的另一栏（inert，不进无障碍树；它的顶栏不显示：split.css）
 */
function PaneView({ pane, target, focused, style, hidden }: { pane: PaneId; target: Current | null; focused: boolean; style?: CSSProperties; hidden: boolean }) {
  const ws = useStore(workspaceStore);
  useStore(tabsStore, state => state.tabs.length);
  const gone = target ? tabGone(target, ws) : false;
  // 「全部文件」里一个文件的信息页（A4，FileInfo.tsx）：显示着的文档页照常离开（ReportFrame 没有 slug 时什么也不显示），后台的网页照旧留着。
  // 开着两个以上标签、这一栏开着的找不到了（TB7）：标签留着，这里说它怎么了（TabMissing.tsx），显示着的页照常离开
  const info = target?.kind === 'file' && !gone;
  const page = target?.kind === 'page' && !gone ? pageOf(target.slug, ws) : undefined;
  // 扩展提供的条目（有网址的）是网页，在 LinkFrames 里；它的扩展暂时读不出文件时，打开着的网页照旧留着
  const web = target?.kind === 'extension' && !gone && (extensionEntry(target.slug, ws)?.entry.url || extensionUnreadable(target.slug, ws)) ? target.slug : null;
  const doc = target?.kind === 'document' && !gone && ws.reports[target.slug] ? target : null;
  // 换报告不换 ReportFrame（它在原位置载入另一份，画好了才换上）；自定义页也一样。打开的是扩展的条目时它什么也不显示
  // （显示着的页面回答了 prepare-close 才移除），网页在 LinkFrames 里（最近的几个留在后台，切回来不重新加载）
  const key = page ? pageKey(target!.slug) : doc ? tabKey(doc) : null;
  const title = page ? pageTitle(page) : web ? extensionEntry(web, ws)?.entry.title ?? '' : doc ? reportTitle(ws.reports[doc.slug]) : '';
  // 首页顶上（5a-B）：我的文档还是旧版的布局时，和侧栏里那一节同一张小卡片（有了迁移时是同一行字）；点过「稍后」就不在这里说
  const home = Boolean(page) && firstPage(ws)?.slug === target!.slug;
  // 「全部文件」里的一个文件：文件视图（图片、PDF、音视频；别的是信息页 FileInfo），看得见时 active（媒体查看 P3，features/preview/FileView.tsx）；
  // 视图把工具放到它这一栏的顶栏上（用户 2026-12-16：只有一行顶栏；2026-12-18 第 88 条起每栏一条顶栏）
  const note = info ? <FileView key={target!.slug} slug={target!.slug} active={!hidden} pane={pane} />
    : gone ? <TabMissing key={`${target!.kind}:${target!.slug}`} target={target!} /> : null;
  return (
    <div className={cls('report-pane', focused && 'focused')} data-pane={pane} style={style} inert={hidden || undefined} aria-hidden={hidden || undefined}>
      <Topbar pane={pane} />
      {home ? <HomeMigration /> : null}
      {note}
      {doc ? <DocNotice slug={doc.slug} pane={pane} hidden={hidden} /> : null}
      <ReportFrame pane={pane} slug={key} title={title} />
      <LinkFrames current={web} />
    </div>
  );
}

/**
 * 分隔线的菜单（分屏 SV5：手柄、右键分隔线）：交换两侧、关闭左侧、关闭右侧、恢复一半一半（已经是一半一半时灰着）。
 * 左右是点的时候的左右（交换两侧以后「左侧」是原来的右侧）；关闭一侧照常离开那一栏的页面，它的标签留在标签条上（splitNav.ts closeSide）
 */
function splitMenu(): MenuEntry[] {
  return [
    { icon: 'swap', label: t('交换两侧'), onSelect: () => { swapSides(); } },
    { icon: 'close', label: t('关闭左侧'), onSelect: () => void closeSide(splitStore.get().left) },
    { icon: 'close', label: t('关闭右侧'), onSelect: () => void closeSide(otherSlot(splitStore.get().left)) },
    { kind: 'sep' },
    { icon: 'fullWidth', label: t('恢复一半一半'), disabled: splitStore.get().ratio === DEFAULT_RATIO, onSelect: () => splitStore.set(state => (state.other && state.ratio !== DEFAULT_RATIO ? { ...state, ratio: DEFAULT_RATIO } : state)) },
  ];
}

/**
 * 两栏之间的分隔线（分屏 SV3、SV5）：1px 的线，左右各 3px 可拖；指针移上、拖着时线变成 2px 的 --borStrTra，和侧栏的拉宽条一样（split.css）。
 * 拖动照侧栏的拉宽条（Sidebar.tsx Resizer）：抓住指针，body.resizing（两栏的 iframe 不接指针，report.css），比例照指针的位置，夹在每栏至少 PANE_MIN 以内；
 * 双击（手柄上也是：第一下开菜单、第二下关掉，再回到一半一半）回到一半一半。比例跟着窗口存（会话恢复，state/tabs.ts），不跨窗口。
 * 手柄（SV5，.split-handle）：线中间的六个点（--texTer，指针移上分隔线时才显出来），点它开分隔线的菜单（splitMenu，Gallery 的菜单卡片；
 * 指针按下就被抓住了，所以点击由抬起时认：没有移动过 4px 的是点击，移动过的是拖，照样改比例；键盘 Enter、空格走按钮自己的 click）；右键分隔线开同一个菜单
 */
function SplitDivider({ panes }: { panes: RefObject<HTMLDivElement | null> }) {
  // 按下就抓住指针（手柄上也是：指针一移出手柄就进了页面的框，页面的框收不到工作台的移动）；grab：按下处离线的左边多远，from：按下的横坐标，
  // onHandle：按在手柄上；live：已经算拖了（线上按下立刻，手柄上要移动 4px）
  const drag = useRef<{ grab: number; from: number; onHandle: boolean; live: boolean } | null>(null);
  const menuOpen = usePopoverOwner('split-menu');
  const ratioAt = (x: number) => {
    const box = panes.current?.getBoundingClientRect();
    if (!box?.width || !drag.current) return null;
    return clampRatio((x - drag.current.grab - box.left) / (box.width - DIVIDER), box.width);
  };
  const start = (line: HTMLElement) => {
    if (!drag.current) return;
    drag.current.live = true;
    line.classList.add('on');
    document.body.classList.add('resizing');
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真实 pointerId */ }
    drag.current = { grab: e.clientX - e.currentTarget.getBoundingClientRect().left, from: e.clientX, onHandle: Boolean((e.target as Element).closest('.split-handle')), live: false };
    if (!drag.current.onHandle) start(e.currentTarget);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    if (!drag.current.live) {
      if (Math.abs(e.clientX - drag.current.from) < 4) return;
      start(e.currentTarget);
    }
    const ratio = ratioAt(e.clientX);
    if (ratio !== null) splitStore.set(state => (state.other && state.ratio !== ratio ? { ...state, ratio } : state));
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const was = drag.current;
    if (!was) return;
    drag.current = null;
    e.currentTarget.classList.remove('on');
    document.body.classList.remove('resizing');
    // 手柄上按下又抬起、没有拖：这是手柄的点击（指针被抓住了，click 落在分隔线上，不落在手柄上），开分隔线的菜单
    if (was.onHandle && !was.live && e.type === 'pointerup') { const knob = e.currentTarget.querySelector<HTMLElement>('.split-handle'); if (knob) open(knob); }
  };
  const open = (anchor: HTMLElement, point?: { x: number; y: number }) => openMenu(anchor, splitMenu(), { ownerKey: 'split-menu', ...(point ? { point } : { placement: 'right-start' as const }) });
  return (
    <div
      className="split-divider"
      role="separator"
      aria-orientation="vertical"
      data-tip={t('拖动调整宽度，双击恢复一半一半')}
      data-tip-pos="cursor"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={e => { e.preventDefault(); open(e.currentTarget, { x: e.clientX, y: e.clientY }); }}
      onDoubleClick={() => splitStore.set(state => (state.other && state.ratio !== DEFAULT_RATIO ? { ...state, ratio: DEFAULT_RATIO } : state))}
    >
      <button
        type="button"
        className={cls('split-handle', menuOpen && 'menu-open')}
        aria-label={t('分屏选项')}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        data-tip={t('分屏选项')}
        data-tip-pos="cursor"
        onClick={e => { if (e.detail === 0) open(e.currentTarget); }} // 键盘（Enter、空格）按下的；鼠标的在 onPointerUp
      >
        <svg viewBox="0 0 8 14" aria-hidden="true">
          {[2.5, 7, 11.5].flatMap(y => [2, 6].map(x => <circle key={`${x}:${y}`} cx={x} cy={y} r="1.15" />))}
        </svg>
      </button>
    </div>
  );
}

/** 首页顶上的迁移小卡片（5a-B）：默认文件夹「我的文档」还是旧版的布局（features/migration/MigrationSidebar.tsx oldPlaces 的 mine）时 */
function HomeMigration() {
  const ws = useStore(workspaceStore);
  const mig = useStore(migrationStore, s => s.side);
  const mine = oldPlaces(ws, mig).mine;
  if (!mine || (!showsNote(mine) && !mine.migration)) return null;
  return <div className="home-mig" role="note">{showsNote(mine) ? <OldNote old={mine} wide /> : <OldLine old={mine} />}</div>;
}

/**
 * 空工作区（2026-11-17 定的）：和空白的自定义页同一种样子（editor/page/board/hint.mjs showBlank：左对齐的淡灰框，520 宽，
 * 离顶上约 18% 窗口高）：标题、一句怎么开始、「跟 Agent 说，比如：」、一句可以复制给 Agent 的话（写着 Gallery，Agent 才会用上 skill）带「复制」，
 * 最后是淡蓝的「新建文档」。复制之后按钮变成「已复制」，提示条说「已复制，交给 Agent 就行」（和自定义页、安装 Skill、迁移卡片的那一句一样）
 */
function EmptyWorkspace() {
  const [copied, setCopied] = useState(false);
  const ask = t('用 Gallery 写一份周报：这周做了什么，下周打算做什么。');
  const copy = () => {
    navigator.clipboard?.writeText(ask).then(() => {
      setCopied(true);
      toast(t('已复制，交给 Agent 就行'), { routine: true });
    }, () => toast(t('没能复制：浏览器不允许写剪贴板。'), { tone: 'error' }));
  };
  return (
    <div className="report-state report-empty">
      <div className="report-blank" role="note" aria-label={t('还没有文档')}>
        <p className="report-blank-title">{t('还没有文档')}</p>
        <p>{t('新建一份自己写，或者让 Agent 来写。')}</p>
        <p className="report-blank-ask">{t('跟 Agent 说，比如：')}</p>
        <div className="report-blank-say">
          <span>{ask}</span>
          <button type="button" className="report-blank-copy" onClick={copy}>{copied ? t('已复制') : t('复制')}</button>
        </div>
        <div className="report-state-actions">
          <button className="dialog-btn primary" onClick={e => newHere(e.currentTarget)}>{t('新建文档')}</button>
        </div>
      </div>
    </div>
  );
}

/** 空白页上的「新建文档」：建在文件夹里（阶段 3c），没有文件夹时打开「添加文件夹…」（FolderForm.tsx newOrAddFolder） */
const newHere = (anchor: HTMLElement) => newOrAddFolder(anchor);

/** 换上的新页面最多等它这么久（毫秒）：一直没准备好也换上，不让读者停在旧页面上（写作偏好的对话框也用它） */
export const SWAP_TIMEOUT = 15000;
/** 读者离开的那一篇有修改没保存的提示条留多久（毫秒）：两行字，带「打开」（sayUnsaved） */
const LEFT_NOTICE_FOR = 10000;

/** 等 iframe 里的页面再画两帧（主题、滚动位置都已经画出来）；读不到它的窗口时等工作台自己的两帧 */
export const painted = (frame: HTMLIFrameElement) => new Promise<void>(resolve => {
  const view = frame.contentWindow;
  const timer = window.setTimeout(resolve, 300);
  if (!view) { resolve(); return; }
  const done = () => { clearTimeout(timer); resolve(); };
  try {
    view.requestAnimationFrame(() => view.requestAnimationFrame(done));
  } catch {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }
});

/**
 * 后台载入的另一份报告能不能换上了：套件已经把它显示出来（data-doc-ready：直接打开它时读者也是这时
 * 才看到它，在这之前套件压着首帧，styles/base.css），或者它不是套件压着首帧的页面（服务器的出错页），已经载入完。
 * 还是 iframe 起初的空白文档（about:blank）时不算。
 */
function drawn(frame: HTMLIFrameElement) {
  try {
    const doc = frame.contentDocument;
    if (!doc || doc.URL === 'about:blank' || !doc.documentElement) return false;
    return doc.documentElement.hasAttribute('data-doc-ready') || (doc.readyState === 'complete' && !doc.querySelector('body > .doc-page'));
  } catch { return true; } // 读不到（不同源）：直接换上
}

/**
 * 后台载入的另一份报告一画出来（drawn）就调 go，返回停止盯着的函数。套件标上 data-doc-ready 是在页面的一帧里
 * （ui.js 的 requestAnimationFrame），MutationObserver 在同一帧里就听到，这时换上，读者看到它和直接打开时是同一帧，
 * 不必再等两帧（painted）；每帧看一次 iframe 里是不是已经换成真正的文档（换了就盯着它的根元素，页面自己重新载入
 * 也跟过去），出错页也是这样看到它载入完。写作偏好的对话框载入它的页面时也这样等。
 */
export function watchDrawn(frame: HTMLIFrameElement, go: () => void): () => void {
  let watched: Element | null = null;
  let tick = 0;
  const check = () => {
    if (!drawn(frame)) return false;
    stop();
    go();
    return true;
  };
  const observer = new MutationObserver(check);
  const look = () => {
    if (check()) return;
    try {
      const doc = frame.contentDocument;
      if (doc && doc.URL !== 'about:blank' && doc.documentElement && doc.documentElement !== watched) {
        watched = doc.documentElement;
        observer.observe(watched, { attributes: true, attributeFilter: ['data-doc-ready'] });
      }
    } catch { /* 不同源：drawn 已经算画好了 */ }
    tick = requestAnimationFrame(look);
  };
  function stop() {
    cancelAnimationFrame(tick);
    observer.disconnect();
  }
  tick = requestAnimationFrame(look);
  return stop;
}

/** 工作台这一次载入是怎么来的（PerformanceNavigationTiming 的 type：navigate、reload、back_forward），读不到时空 */
const navigationType = () => {
  try { return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? ''; } catch { return ''; }
};
/** 这个工作台文档自己的记号：报告区在同一个文档里重新建起来（kept-view.mjs shownBefore） */
const DOC = (() => { try { return performance.timeOrigin; } catch { return 0; } })();
/**
 * 工作台这一次离开是 Vite 要重新载入它（开发时：源文件变了，或者开发服务断了、回来以后），不是读者按 F5：
 * 读者自己的刷新什么都不留，页面从开头开始（用户 2026-11-20），Gallery 自己的重新载入回到原处（kept-view.mjs shownBefore）。
 * - 连接断了（开发服务停了）：它连上以后一定重新载入。读者按 F5 时连接也断（在 beforeunload 之后），那一次不算，和 Vite 自己一样（它的
 *   willUnload）；报告区已经拆掉（连不上服务时）的话，它记下的那一页也改成 Vite 要重新载入（shownByVite）。
 * - 它说要整页重新载入（vite:beforeFullReload）：改的是别的 HTML 文件（工作区里的文档）时它也这样说、却不载入这一页，所以照它
 *   自己的判断（vite/dist/client/client.mjs 的 full-reload：改的不是 HTML，或者就是这一页的 HTML）才算。
 */
let viteLost = false;
let viteFull = false;
const viteReloads = () => viteLost || viteFull;
if (import.meta.hot) {
  let unloading = false;
  addEventListener('beforeunload', () => { unloading = true; });
  import.meta.hot.on('vite:beforeFullReload', (payload: { path?: string }) => {
    const path = payload?.path;
    const page = decodeURI(location.pathname);
    const changed = path ? import.meta.env.BASE_URL + path.slice(1) : '';
    if (!path || !path.endsWith('.html') || path === '/index.html' || page === changed || (page.endsWith('/') && `${page}index.html` === changed)) viteFull = true;
  });
  import.meta.hot.on('vite:ws:disconnect', () => {
    if (unloading) return;
    viteLost = true;
    shownByVite();
  });
}

interface Page {
  slug: string; frame: HTMLIFrameElement; conn: SessionConnection;
  /** 请重新显示时滚到的位置（again） */ asked?: { x: number; y: number };
  /** 交给它的读者上次离开它的地方（recall.ts），换上之前放到那里 */ view?: LeftView | null;
  /** 热页（keepsPage）：到时丢掉它的计时器、它有多少个元素、离开时文件在哪里、页面歇下了没有（rest 的回答） */
  warmTimer?: number; count?: number; rel?: string; resting?: Promise<boolean>;
}

/**
 * 读者在这一页的哪里（离开它时记下，recall.ts）：编辑页自己说（__galleryViewNow：viewNow，带光标；还没回到交给它的地方时是那个地方），
 * 自定义页和还没开始的编辑页按窗口顶上的元素（placeIn）；还藏着、没放好的页面是交给它的那个地方；读不到（另一个源、空白页）时 null
 */
function viewOf(page: Page): unknown {
  try {
    if (page.view && page.frame.hasAttribute('data-pending')) return page.view;
    const win = page.frame.contentWindow as (Window & { __galleryViewNow?: () => unknown }) | null;
    if (!win || win.document.URL === 'about:blank') return null;
    return win.__galleryViewNow?.() ?? { ...(page.view ?? {}), ...placeIn(win) };
  } catch {
    return null;
  }
}

/** 换上一个回到读者离开时那里的页面：放到那里（窗口顶上的元素，reading-place.mjs goBackTo），在它被看到之前 */
function placeAt(frame: HTMLIFrameElement, view: LeftView) {
  try {
    const win = frame.contentWindow;
    if (win && win.document.URL !== 'about:blank') goBackTo(win, view);
  } catch { /* 读不到：页面自己放（kept-view.mjs handedView） */ }
}

interface Next extends Page {
  timer: number; stop: () => void; hadFocus: boolean; /** 报告区顶上等的时候的细线（.report-loading） */ line: HTMLElement;
  /** 换回来的热页（warmBack）：换上之前又换走时回到热页里，不移除；换上以后叫醒它（wake），焦点照读者离开它时（光标在它里面）回去 */ warm?: boolean; back?: LeftView | null;
}

/**
 * 热页（docs/workbench.md「Kept pages」）：刚离开的几页不移除，藏起来留着（data-warm），回去时直接换上，不重新载入，读者停在离开时那里。
 * 0.5.3 及以前只留一个、只留还开在标签里的 Markdown；在侧栏里点来点去（只有一个标签）时一个都不留，每次都从头载入。
 * - 留哪些（keepsPage）：Markdown 和 Gallery 文档的文档视图，连着、没有在等的字（没有在等停顿或正在保存、没有卡片、连得上服务、
 *   文件没在外面改过）、没请过重新显示、不是换视图交接给它的只读页、不是原文降级页；而且页面自己会歇着（有 rest 这个命令：
 *   src/editor/page/resting.mjs）。表格、文本、普通网页、自定义页没有，照旧移除：普通网页在里面的沙盒框里跑作者自己的脚本和声音，
 *   外面停不下来；另外几种各有各的事件流，重新载入本来就快。
 * - 留多少（keep.ts）：最多 5 个、合起来 4 万个元素；很重的（2 万个元素起）只留一个、一分钟。机器内存小时少留，分屏时不留（warmBudget 0）。
 * - 留着的不占连接：页面歇下时关掉自己的事件流，由服务替它听着（src/server/page-rest.mjs；同一个地址最多 6 条连接）；动画、定时器、声音也停。
 * - 回去时先问页面它还是不是文件现在的样子（rested）：文件、改名移动、页面块、图片、字体与布局，有一样变了，或者服务不认得它了（重启过），
 *   就丢掉它、在后台重新载入，和没留过一样；读者看不到旧的闪一下。没变才换上，再叫醒它（wake：自己接着听）。
 * - 从头开始的规矩不变（recall.ts）：该从头开始的那次不用留着的，重新载入。
 * - 文件不在列表里了、改名或移动了、报告区拆掉时丢掉（移除，pagehide 里它照常存崩溃缓冲）。
 */

/**
 * 报告页的 iframe 由这里直接管理，不经 React（ReportFrame 一挂上就建一个，卸下时全部移除）。显示着的页面之外，
 * 最多还有一个在后台载入（data-pending：叠在原位置、一样大、看不见），两种情况：
 * - 文件被别人改了、报告页请工作台重新显示（会话的 reload）：后台载入同一份，等它连上、拿到主题、滚动位置和
 *   光标都恢复、画出来以后，一下子换上，旧的移除；读者看不到刷新。旧页面在这期间不能操作（inert），它已经不再保存；
 *   但滚轮照样滚它（工作台把滚轮转给它），换上之前把它滚到的位置（窗口顶上的元素）交给新页面（会话的 place），
 *   读者在载入的这一两秒里滚动不会白滚（用户 2026-11-12：Agent 写入时页面滚不动）。
 * - 换到另一份报告（show）：点下去就开始载入新的，旧页面同时保存还在等的修改（navigation.ts 的 openReport
 *   先发 prepare-close，不等回答）。旧页面马上不能操作（inert），会话、标题、批注都还是它的；
 *   新页面画出来（drawn）、旧页面回答了 prepare-close（guard.ts left），才换上新的、移除旧的，会话随之换过去。
 *   服务器生成新页面和旧页面保存同时进行，读者也不再看到中间的空白页。还没换上又点了别的，后台那个换成新点的；
 *   点回显示着的那份，后台那个丢掉，旧页面恢复可以操作（它在换走期间请过重新显示的，这时再载入）。
 * iframe 都在 show 之后的一个微任务里才建：开发时 React 的 StrictMode 把刚挂上的效果先撤掉再跑一遍，
 * 撤掉（dispose）时还没建，就不会先发一个马上取消的请求，让服务器白白生成一遍页面、真正的请求排在它后面。
 * 工作台自己把显示着的那一页重新显示（读者没有要）：开发时 Vite 的整页刷新（开发服务重启后连上时也是），
 * 或者报告区被拆掉又建起来（连不上服务又连上、开发时的热更新）。这时第一个页面是离开时显示着的那一页的话，
 * 读者在那一页离开时的位置（页面 pagehide 时记下的，kept-view.mjs leaveView）交给它（keepLeft），
 * 它也像重新显示同一份那样在后台载入、恢复了位置、画好再显示（data-pending，onReady 里 reveal），读者看不到它从顶上跳下去。
 * 读者自己按 F5 不算：从开头开始（用户 2026-11-20）。
 * 换到别的页面时，读者在显示着的那一页的哪里记在 recall.ts（打开的一换就读，unsubNav 那里）；回到一页、离开它不到 RECALL_FOR 时，
 * 新页面带着那个地方载入（iframe 的 data-view，页面自己取：光标、详情卡片、画完以后再放一次），换上之前工作台先把它放好（placeAt），
 * 第一帧就在那里；有光标、焦点又空着（focusFree）时焦点给它，光标随之回去（编辑页的 restoreView，不滚动）。
 * 分屏（SV3，docs/workbench.md「Split view」）时每栏一个控制器（pane：它的槽），各管各的页面、会话（attachSession 的 pane）、提示条站的高度、
 * 卡片（cards.ts）、热页；读者离开时记位置（recall.ts）、工作台离开时记显示着的是哪一页（kept-view.mjs）只由焦点栏记；记录详情的工具栏分屏时不借
 * （band.ts）；分屏时不留热页（state/split.ts warmBudget），进分屏时已有的丢掉。页面里按下、聚焦、转来快捷键时，这一栏成为焦点栏（focusHere）。
 */
function createFrames(view: HTMLDivElement, { pane }: { pane: PaneId }) {
  const theme = () => (isDarkState(themeStore.get()) ? 'dark' : 'light');
  /** 这一栏是不是焦点栏（单栏时总是） */
  const isFocus = () => splitStore.get().focus === pane;
  /** 载入 slug 那一页时读者该在哪里（recall.ts）：焦点栏照 goTo 说的；另一栏（恢复的分屏、它的标签换了键）照它自己的标签记着的 */
  const recallHere = (slug: string) => recall(slug, isFocus() ? {} : { tab: splitStore.get().other?.tab });
  /** 读者在这一栏里做了什么（页面里按下、聚焦，页面转来快捷键、要打开链接、换视图）：分屏时它成为焦点栏（state/splitNav.ts focusPane；单栏什么也不做） */
  const focusHere = () => { if (!isFocus()) focusPane(pane); };
  /** 现在能留多少热页：单栏照这台机器（keep.ts），分屏 0 个 */
  const warmRoom = () => {
    const room = roomNow();
    return { ...room, most: warmBudget(splitStore.get(), room.most) };
  };
  let shown: Page | null = null;
  let next: Next | null = null;
  /** 显示着的页面请过重新显示（它已经停下，不再保存）：换走它期间不理，回到它时再载入 */
  let asked = false;
  /** show 要的报告，下一个微任务里照办 */
  let wanted: string | null = null;
  let disposed = false;
  /** 页面最近一次放上的提示条的编号：它说收起时只收这一条 */
  let pageNotice = 0;
  /** 那一条说的是有修改没保存（protocol.ts Unsaved）时：哪一页说的、它的原话，现在说的是不是读者已经离开它的那一种 */
  let unsavedNotice: { frame: HTMLIFrameElement; slug: string; notice: Notice & { unsaved: Unsaved }; away: boolean } | null = null;
  /** 还没显示过第一个页面（它看工作台是不是在重新显示离开时的那一页） */
  let first = true;
  /** 重新显示的第一个页面最多等它这么久就显示 */
  let revealTimer = 0;
  /** 按下一行时先载入的那一页（press，state/ahead.ts）：点击成了就用它（apply），不然丢掉 */
  let ahead: { slug: string; frame: HTMLIFrameElement; conn: SessionConnection } | null = null;
  const dropAhead = () => {
    if (!ahead) return;
    ahead.conn.dispose();
    ahead.frame.remove();
    ahead = null;
  };
  /** 留着的热页（见上），先离开的在前 */
  let warm: Page[] = [];
  const isWarm = (frame: HTMLIFrameElement) => warm.some(page => page.frame === frame);
  /** 读者已经离开了这一页：打开的换成了别的，它只等着被换下（swap、clear），或者这一栏收起了（dispose）；还在载入的、按下时先载入的不算 */
  const isLeft = (frame: HTMLIFrameElement) => disposed || (shown?.frame === frame ? Boolean(next) && next!.slug !== shown.slug : next?.frame !== frame && ahead?.frame !== frame && !isWarm(frame));
  /**
   * 有修改没保存：读者还在这一页时照页面说的（在左下方的卡片上选）；已经去了别的文档时，左下方什么都没有，改说是哪一篇、字还在哪里，
   * 带「打开」回到它（docs/editor.md「Conflicts」）
   */
  const sayUnsaved = (frame: HTMLIFrameElement, slug: string, notice: Notice & { unsaved: Unsaved }) => {
    const away = isLeft(frame);
    const { count, clash, words, side } = notice.unsaved;
    const detail = words && side === 'left' ? (clash ? t('文件里的同一处刚好也被改了。你写的字还留着，回到这个工作簿会列在左下方。') : t('你写的字还留着，回到这个工作簿会列在左下方。'))
      : words ? (clash ? t('文件里的同一处刚好也被改了。你写的字还留着，回到这一篇会列在右下方。') : t('你写的字还留着，回到这一篇会列在右下方。'))
      : clash ? t('文件里的同一处刚好也被改了。') : undefined;
    pageNotice = away
      ? toast(t('「{0}」里有 {1} 处修改没有保存', titleOf(slug), count), { tone: 'error', detail, duration: LEFT_NOTICE_FOR, pane: disposed ? undefined : pane, ...(isPageKey(slug) ? {} : { action: t('打开'), onAction: () => void openReport(slug) }) })
      : toast(notice.text, { tone: notice.tone, duration: notice.hold, pane });
    unsavedNotice = { frame, slug, notice, away };
  };
  /** 打开的换了（或又点了回来）：还站着的那一条照读者现在在哪里重说 */
  const resayUnsaved = () => {
    if (!unsavedNotice || !toastShown(pageNotice)) { unsavedNotice = null; return; }
    const { frame, slug, notice, away } = unsavedNotice;
    // 又打开了那一篇（重新载入的一页）：它自己列出来，这一条收起，不盖着卡片
    if (away && next?.slug === slug && next.frame !== frame) { hideToast(pageNotice); unsavedNotice = null; return; }
    if (isLeft(frame) !== away) sayUnsaved(frame, slug, notice);
  };
  /** 丢掉一个热页：断开会话，移除它的框 */
  const dropWarm = (page: Page) => {
    warm = warm.filter(each => each !== page);
    clearTimeout(page.warmTimer);
    page.conn.dispose();
    page.frame.remove();
  };
  /** 多出来的丢掉（keep.ts：先离开的先走） */
  const fitWarm = () => {
    for (const page of overRoom(warm.map(page => ({ page, count: page.count ?? 0 })), warmRoom())) dropWarm(page.page);
  };
  /** 等空下来再丢（最多一秒）：移除一页大的要几十到几百毫秒，不压在换上另一页的那一刻 */
  const fitSoon = () => {
    const idle: typeof window.requestIdleCallback | undefined = window.requestIdleCallback; // Safari 没有
    if (idle) idle(fitWarm, { timeout: 1000 });
    else window.setTimeout(fitWarm, 300);
  };
  /** 文件不在了（进了回收站、文件夹移除了：工作区的列表里没有它），或者改了名、移到了别处的热页丢掉（workspaceStore 变了时） */
  const trimWarm = () => {
    if (!warm.length) return;
    const listed = workspaceStore.get().reports;
    for (const page of [...warm]) if (!listed[page.slug] || (listed[page.slug].rel ?? '') !== page.rel) dropWarm(page);
  };
  /** 一个页面现在说的（会话的快照） */
  const saidBy = (page: Page) => {
    let now: SessionSnapshot | null = null;
    page.conn.subscribe(snapshot => { now = snapshot; })();
    return now as SessionSnapshot | null;
  };
  /** 离开的这一页能不能留着（见上）；stopped：它请过重新显示 */
  const keepsPage = (page: Page, to: string, stopped: boolean) => {
    if (disposed || !warmRoom().most || stopped || page.slug === keyEntry(to) || isPageKey(page.slug) || keyFace(page.slug) || page.frame.hasAttribute('data-hand')) return false;
    const format = workspaceStore.get().reports[page.slug]?.format;
    if (format !== 'markdown' && format !== 'gallery-html') return false;
    const said = saidBy(page);
    if (!said?.connected || said.bar?.fallback || !said.commands.includes('rest')) return false;
    const { editing, pending, saving, offline, conflicts, changed } = said.flags;
    return editing && !pending && !saving && !offline && !conflicts && !changed;
  };
  /**
   * 离开的这一页留着：藏起来（和后台载入的一样透明、不接点击，不能操作），大小定住（窗口、侧栏变宽时它不跟着重新排版），请它歇着；
   * 它说不行（嵌着别人的网页，或者文件这时已经不是它显示的）就移除
   */
  const warmUp = (page: Page) => {
    for (const same of warm.filter(each => each.slug === page.slug)) dropWarm(same);
    const { frame } = page;
    const { width, height } = frame.getBoundingClientRect();
    frame.inert = true;
    frame.setAttribute('data-pending', '');
    frame.setAttribute('data-warm', '');
    if (width && height) Object.assign(frame.style, { width: `${width}px`, height: `${height}px`, inset: '0 auto auto 0' });
    page.asked = undefined;
    page.view = null;
    page.count = frame.contentDocument?.getElementsByTagName('*').length ?? 0;
    page.rel = workspaceStore.get().reports[page.slug]?.rel ?? '';
    const inTab = tabsStore.get().tabs.some(tab => tabKey(tab.target) === page.slug);
    page.warmTimer = window.setTimeout(() => dropWarm(page), keepFor(page.count, inTab, RECALL_FOR));
    warm.push(page);
    page.resting = page.conn.command('rest', {}, 5000).then(answer => answer.ok);
    void page.resting.then(rests => { if (!rests && warm.includes(page)) dropWarm(page); });
    fitSoon();
  };
  /** 从热页里拿出来（还藏着） */
  const takeWarm = (page: Page) => {
    warm = warm.filter(each => each !== page);
    clearTimeout(page.warmTimer);
    page.frame.removeAttribute('data-warm');
    page.frame.title = view.dataset.title ?? page.frame.title;
  };
  /** 拿出来的热页还是不是文件现在的样子（页面去问服务；连不上服务时照样显示，和开着的页面一样）。没答上来：不算 */
  const stillFresh = async (page: Page) => {
    if (!(await page.resting)) return false;
    const answer = await page.conn.command('rested', {}, 1500);
    return answer.ok && (answer as { fresh?: boolean }).fresh === true;
  };
  /** 热页要显示了：大小照旧跟着报告区；大小变过、或者藏着的时候丢了滚动位置的，放回读者离开时那里 */
  const unfreeze = (frame: HTMLIFrameElement, left: LeftView | null | undefined) => {
    const before = frame.getBoundingClientRect();
    Object.assign(frame.style, { width: '', height: '', inset: '' });
    const now = frame.getBoundingClientRect();
    const moved = Math.abs((frame.contentWindow?.scrollY ?? 0) - (left?.y ?? 0)) > 1;
    if (left && (moved || Math.abs(before.width - now.width) > 0.5 || Math.abs(before.height - now.height) > 0.5)) placeAt(frame, left);
  };
  /** 换回一个热页：当作已经画好的后台页（不再透明是在 swap 里） */
  const warmBack = (page: Page, left: LeftView): Next => {
    takeWarm(page);
    return { slug: page.slug, frame: page.frame, conn: page.conn, resting: page.resting, hadFocus: false, stop: () => {}, timer: 0, line: document.createElement('div'), view: null, warm: true, back: left };
  };
  /** 每个页面说过的底部面板占到离框底多高：显示着的那个的，加上框底到窗口底的距离，是提示条要让开的 */
  const rooms = new WeakMap<HTMLIFrameElement, number>();
  const placeToast = () => {
    const frame = shown?.frame;
    const room = frame ? rooms.get(frame) ?? 0 : 0;
    setToastRoom(room && frame ? Math.round(room + window.innerHeight - frame.getBoundingClientRect().bottom) : 0, pane);
  };
  const roomOf = (frame: HTMLIFrameElement, room: number | undefined) => {
    if (typeof room !== 'number') return;
    rooms.set(frame, room);
    if (shown?.frame === frame) placeToast();
  };

  /**
   * 一页的 iframe：文件夹里的文档载入它的文件夹的运行时给的页面（previewUrl）。工作台打开时地址说的那一页，脚本来之前就在载入了
   * （early/start.ts）：焦点栏的第一页就是它、直接显示（或回到读者的位置，那个框一开始就拿着同一个位置：另一个窗口移过来的标签）、没有别的要一开始
   * 就交给页面的（换视图的交接、跟着另一栏）时用那个框，不然丢掉它。pressed：按下一行时先载入的（press）
   */
  const makeFrame = (slug: string, hidden: boolean, title: string, left: LeftView | null = null, pressed = false) => {
    // 换视图交接给这一页的那一手（取走一次，B2）：页面照它定能不能编辑（shared/handover.mjs draftsGate）
    const hand = isPageKey(slug) || pressed ? null : takeHand(slug);
    // 同一个文件的另一种视图在另一栏写着（分屏 split-live）：这一页一开始就跟着（src/editor/page/split-follow.mjs roleGiven）
    const follows = !isPageKey(slug) && splitRoleFor(pane, slug) === 'follow';
    const early = isFocus() ? earlyPage((hidden && !left) || hand || follows ? null : previewUrl(slug), view, left) : null;
    const frame = early ?? document.createElement('iframe');
    frame.className = 'report-frame';
    frame.title = title;
    if (hidden) frame.setAttribute('data-pending', '');
    if (left && !early) frame.setAttribute('data-view', JSON.stringify(left)); // 页面开始时取走（kept-view.mjs handedView）；early 的已经给过了
    if (hand) frame.setAttribute('data-hand', JSON.stringify(hand));
    if (follows) frame.setAttribute('data-split-role', 'follow');
    frame.addEventListener('load', () => hearReader(frame));
    if (early) { hearReader(early); return early; }
    // 按下时先载入的（press）：编辑器等它真的打开了才开始，服务也不当作打开（src/editor/page/ahead.mjs）
    if (pressed) frame.setAttribute('data-ahead', '');
    frame.src = pressed ? `${previewUrl(slug)}?ahead` : handedUrl(slug, hand);
    view.append(frame);
    return frame;
  };
  /**
   * 听页面里的按下（捕获）和聚焦：显示着的那一页里有了，这一栏成为焦点栏（分屏时）。每次载入都挂（新的文档换了一个 window；同一个函数挂两次只算一次）；
   * 读不到的（另一个源）不挂：工作台那一边看焦点落在哪个 iframe 上（ReportPanes）
   */
  const fromPage = (event: Event) => {
    const frame = (event.currentTarget as Window | null)?.frameElement;
    if (frame instanceof HTMLIFrameElement && frame.parentElement === view && !frame.hasAttribute('data-pending')) focusHere();
  };
  const hearReader = (frame: HTMLIFrameElement) => {
    try {
      const win = frame.contentWindow;
      if (!win || win.document.URL === 'about:blank') return;
      win.addEventListener('pointerdown', fromPage, true);
      win.addEventListener('focus', fromPage);
    } catch { /* 另一个源 */ }
  };

  // 源码、原文视图的页面（键带 ?view=，A5）：会话、链接、批注都按它的条目（去掉 ?view=）：顶栏照旧认得是这一篇
  const connect = (key: string, frame: HTMLIFrameElement): SessionConnection => {
    const slug = keyEntry(key);
    const draft = projectItem(isPageKey(slug) ? slug.slice(1) : slug);
    return connectFrame(frame, {
    slug,
    ...(draft ? { pageSlug: isPageKey(slug) ? '@' + draft.slug : draft.slug } : {}),
    onReady: command => {
      hearReader(frame); // 载入完之前读者就按下了的（load 还没来）
      // 主题、转回来的快捷键都告诉了，批注读好、标记画好了，才换上（自定义页没有批注）。keys 里的 tabs（桌面版、浏览器版都说）：
      // 页面里按着 Ctrl、⌘ 或中键点的链接就请工作台开新标签（open 的 tab），按着 Alt 的开到右侧（open 的 side），不自己开浏览器窗口（TB3，state/tabOpen.ts）
      const told = Promise.all([command('theme', { theme: theme() }), command('keys', keysToTell()), ...(isPageKey(slug) ? [] : [command('annotate')])]);
      const pending = next;
      if (pending?.frame === frame) void told.then(() => painted(frame)).then(() => swapWhenLeft(pending));
      else if (shown?.frame === frame && frame.hasAttribute('data-pending')) void told.then(() => painted(frame)).then(() => reveal(frame));
    },
    // 转来的快捷键作用于这一栏：先让它成为焦点栏（在右栏按 Mod+K，搜的是右栏）
    onKey: key => {
      if (!FOCUS_KEYS.has(key)) focusHere();
      (KEYS[key] ?? desktopKeys()[key])?.();
    },
    // 报告页的提示（已保存、合并、冲突、离线……）用工作台的提示条，站在页面底部的面板上面
    // 收起时只收它自己的那一条（工作台自己的提示，例如别的页面刚被 Agent 更新，不跟着收）
    onNotice: notice => {
      const { text, tone, hold, room, download, unsaved } = notice;
      roomOf(frame, room);
      if (isWarm(frame)) return; // 热页说的：读者看不到它
      if (text && unsaved) { sayUnsaved(frame, slug, { ...notice, unsaved }); return; }
      // 页面说收起的是它自己那一句（到时间了）；读者离开以后改说的那一条照自己的时间走，换上的那一页收起它早先的一句时也不收它
      if (!text && unsavedNotice?.away) return;
      unsavedNotice = null;
      // 说在这一栏下面（分屏时；单栏照旧在正中）。带着可以存成文件的字的（分屏里没等到编辑权的字）：给「下载成文件」
      const keep = download && typeof download.text === 'string' ? { action: t('下载成文件'), onAction: () => downloadWords(download.text, typeof download.name === 'string' && download.name ? download.name : 'text.txt') } : {};
      if (text) pageNotice = toast(text, { tone, duration: hold, pane, ...keep }); else hideToast(pageNotice);
    },
    onNoticeRoom: room => roomOf(frame, room),
    onReload: (live, keys) => reload(frame, live, keys),
    // 文件夹里的文档的页面里的链接说的是它自己文件夹里的文档（或写明了另一个文件夹）；tab 的（Ctrl、⌘、中键）在新标签里开，side 的（Alt）开到右侧
    onOpen: (place, tab) => {
      focusHere(); // 在这一栏里点的链接：在这一栏（焦点栏）里打开
      const intent = tab ? 'new' as const : (place as { side?: unknown }).side === true ? 'side' as const : 'replace' as const;
      void (draft ? openDraftPlace(isPageKey(slug) ? slug.slice(1) : slug, place, intent) : openPage(place, intent));
    },
    onJump: (block, place) => stepWithin(slug, block, place),
    // 页面里新建了子页面（页面块、Markdown 的「/子页面」）：这一页在侧栏里展开，新的那一行读出来
    onSubpage: (doc, dir) => revealSubpage(slug, doc, dir),
    // 批注的撤销交给条目（转给它的文件夹的运行时放回）；联网的同意由服务记下
    onAnnotationsRemoved: items => offerAnnotations(slug, items),
    // 卡片上的「允许访问」：组件列表里的同一个同意框；允许了，页面从事件流听到，块自己重新取
    onConsent: block => { void askNetConsent(block); },
    // 网页顶上「这个页面要联网」里的「文件夹设置」：这个文件夹的设置卡片，开在点的地方，停在「允许联网」上
    onFolderSettings: ask => openFolderSettingsFor(slug, frame, ask),
    // Excel 工作簿出错页上的三个按钮：和顶栏「更多」里的同一项一样做（这个文件在列表里的文件夹和相对路径）
    onFileAction: action => {
      const listed = workspaceStore.get().reports[slug];
      if (!listed?.workspace) return;
      const rel = listed.rel ?? '';
      if (action === 'copy-path') copyFolderPath(listed.workspace, rel);
      else if (action === 'reveal') void revealFolderPath(listed.workspace, rel);
      else void openInExternalEditor(listed.workspace, rel);
    },
    // 页面上的「回到文档视图写进去」「回到源码视图」（B2）：和顶栏的开关一样换视图（先交接）；只认显示着的那一页的
    onFace: face => {
      if (shown?.frame !== frame) return;
      focusHere();
      void showFace(face as TabFace | null);
    },
    // 跟着的页面说读者要在这里写（分屏 split-live：按下、按键、聚焦，src/editor/page/split-follow.mjs）：这一栏成为焦点栏、写这个文件（state/splitHand.ts）
    onEditHere: () => {
      if (shown?.frame !== frame) return;
      focusHere();
      editHere(pane);
    },
    });
  };

  /** 回到读者上次离开的地方的页面换上了：光标在那一页里、焦点又空着时，焦点给它（页面放回光标，不滚动） */
  const focusBack = (frame: HTMLIFrameElement, left: LeftView | null | undefined) => {
    if (!isFocus() || !caretIn(left) || !focusFree()) return; // 分屏时不是焦点的那一栏（它的文件移走了、重新载入）：不把键盘从读者在打字的那一栏拿过来
    frame.removeAttribute('data-no-focus');
    frame.focus({ preventScroll: true });
  };
  /** 第一个页面等它画出来（回到读者离开时那里的，watchDrawn）的那个盯着的函数 */
  let revealWatch = () => {};
  /** 后台载入的第一个页面（工作台重新显示的那一页，或回到读者离开它时那里的）：恢复了位置、画好了，显示出来 */
  const reveal = (frame: HTMLIFrameElement) => {
    if (shown?.frame !== frame || !frame.hasAttribute('data-pending')) return;
    clearTimeout(revealTimer);
    revealWatch();
    if (shown.view) placeAt(frame, shown.view);
    frame.removeAttribute('data-pending');
    placeToast();
    focusBack(frame, shown.view);
  };
  // 工作台离开时记下显示着的是哪一页（Vite 重新载入它以后的第一个页面看它）
  const leaving = () => { if (isFocus()) leaveShown(shown?.slug ?? null, DOC, viteReloads()); };
  window.addEventListener('pagehide', leaving);

  /** 丢掉后台的那一页；rewarm：换回来的热页还没换上又换走了，回到热页里（不移除） */
  const drop = (pending: Next, { rewarm = false } = {}) => {
    clearTimeout(pending.timer);
    pending.stop();
    pending.line.remove();
    if (rewarm && pending.warm && !disposed && warmRoom().most) { warmUp({ slug: pending.slug, frame: pending.frame, conn: pending.conn }); return; }
    pending.conn.dispose();
    pending.frame.remove();
  };

  /**
   * 后台载入一个页面：同一份（重新显示）等它连上、恢复了读者的位置、画好再换上（onReady）；另一份一画出来就换上
   * （watchDrawn），不等它的编辑器开始，和直接打开它时读者看到它的时刻一样，会话在它 ready 时连上。
   * 等的时候报告区顶上有一条细线（写作偏好的对话框的那一条，.pref-loading）：0.3 秒还没换上才出来，快的时候什么也看不到；换上、丢掉时拿走
   */
  function load(slug: string, hadFocus: boolean, title: string, left: LeftView | null = null): Next {
    const early = ahead?.slug === slug ? ahead : null;
    if (early) ahead = null;
    const frame = early?.frame ?? makeFrame(slug, true, title, left);
    if (!hadFocus) frame.setAttribute('data-no-focus', ''); // 焦点在别处（对话框、输入框）：它恢复光标时不把焦点抢过去
    const line = document.createElement('div');
    line.className = 'pref-loading report-loading';
    line.setAttribute('role', 'progressbar');
    line.setAttribute('aria-label', t('正在读取文档…'));
    view.append(line);
    const pending: Next = { slug, frame, conn: early?.conn ?? connect(slug, frame), hadFocus, stop: () => {}, timer: 0, line, view: left };
    if (early) open(frame, title, left);
    pending.timer = window.setTimeout(() => void swapWhenLeft(pending), SWAP_TIMEOUT);
    if (slug !== shown?.slug) pending.stop = watchDrawn(frame, () => void swapWhenLeft(pending));
    return pending;
  }

  const sayOpened = (frame: HTMLIFrameElement) => {
    try {
      const win = frame.contentWindow as (Window & typeof globalThis) | null;
      win?.dispatchEvent(new win.Event(OPENED));
    } catch { /* 还没载入：它开始时看 data-ahead */ }
  };
  /** 按下时先载入的那一页真的打开了：交给它读者离开时的地方。它的编辑器等换上、画出来以后才开始（editNow），不和换上抢主线程；最多等半秒多 */
  function open(frame: HTMLIFrameElement, title: string, left: LeftView | null) {
    frame.title = title;
    if (left) frame.setAttribute('data-view', JSON.stringify(left));
    frame.setAttribute('data-ahead', 'open');
    sayOpened(frame);
    window.setTimeout(() => editNow(frame), 600);
  }
  /** 先载入的那一页的编辑器开始 */
  function editNow(frame: HTMLIFrameElement) {
    if (!frame.isConnected || !frame.hasAttribute('data-ahead')) return;
    frame.removeAttribute('data-ahead');
    sayOpened(frame);
  }

  /** 换回来的热页：还是文件现在的样子就换上，不然丢掉它、重新载入（旧的那一页还显示着，读者看不到它变） */
  async function backWhenFresh(pending: Next) {
    const fresh = await stillFresh(pending);
    if (next !== pending) return;
    if (fresh) return swapWhenLeft(pending);
    drop(pending);
    next = load(pending.slug, pending.hadFocus, view.dataset.title ?? '', pending.back ?? null);
  }

  // 要移除的旧页面先回答了 prepare-close（还在等的修改存好了，最多 1.5 秒），再换上；同一份重新显示时，
  // 读者在这期间滚过旧页面（滚轮转给了它）的话，新页面先放到旧页面窗口顶上的那个元素（最多等 0.5 秒）
  async function swapWhenLeft(pending: Next) {
    if (next !== pending) return;
    if (shown) await left(shown.conn);
    if (next !== pending) return;
    const place = shown?.slug === pending.slug ? scrolledSince(shown) : null;
    if (place) await pending.conn.command('place', { place }, 500).catch(() => null);
    // 读者在旧页面接着打的字里，输入法正拼着一个词：等它拼完再换（最多 5 秒），不然只剩下拼音
    for (const until = Date.now() + 5000; next === pending && shown?.slug === pending.slug && composingIn(shown) && Date.now() < until;) await new Promise(resolve => setTimeout(resolve, 50));
    if (next === pending) swap();
  }
  /** 旧页面请重新显示以后，读者打的字进它自己的框（split-follow.mjs going）：输入法是不是正在里面拼着 */
  function composingIn(page: Page) {
    try {
      return (page.frame.contentWindow as (Window & { __galleryComposing?: () => boolean }) | null)?.__galleryComposing?.() === true;
    } catch {
      return false;
    }
  }

  /** 旧页面请重新显示以后又滚过的话，它现在的位置（reading-place.mjs placeIn）；没滚过：null */
  function scrolledSince(page: Page) {
    try {
      const win = page.frame.contentWindow;
      if (!win || !page.asked || (Math.round(win.scrollX) === page.asked.x && Math.round(win.scrollY) === page.asked.y)) return null;
      return placeIn(win);
    } catch {
      return null;
    }
  }

  // 同一份在后台重新载入时旧页面是 inert 的，滚轮落到它下面的报告区：转给它，照常滚动（Ctrl+滚轮是缩放，不管）
  const forwardWheel = (event: WheelEvent) => {
    const page = shown;
    if (!page?.frame.inert || !page.asked || next?.slug !== page.slug || event.ctrlKey) return;
    const win = page.frame.contentWindow;
    if (!win) return;
    const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? win.innerHeight : 1;
    win.scrollBy(event.deltaX * unit, event.deltaY * unit);
    event.preventDefault();
  };
  view.addEventListener('wheel', forwardWheel, { passive: false });

  function swap() {
    const { slug, frame, conn, timer, stop, hadFocus, line, view: left, back, warm: kept } = next!;
    clearTimeout(timer);
    stop();
    line.remove();
    next = null;
    const old = shown;
    // 键盘这时在旧页面里（它还能操作：again 的 live、keys）：换上的页面接着拿键盘。读者这期间去了别处（对话框、输入框）：键盘留在那里
    const active = document.activeElement;
    const holding = Boolean(old) && active === old!.frame;
    const elsewhere = asked && Boolean(old) && !old!.frame.inert && active !== null && active !== document.body && !holding;
    // 旧页面留着（keepsPage，在 asked 清掉之前看）：会话只摘下、不断开
    const keep = old ? keepsPage(old, slug, asked) : false;
    if (kept) unfreeze(frame, back);
    if (left) placeAt(frame, left); // 第一帧就在读者离开时那里
    frame.removeAttribute('data-pending');
    frame.inert = false;
    if (frame.hasAttribute('data-ahead')) void painted(frame).then(() => editNow(frame));
    shown = { slug, frame, conn, view: left };
    asked = false;
    placeToast(); // 换上的页面说过的面板
    attachSession(keyEntry(slug), conn, { pane, keepPrevious: keep }); // 旧页面的会话随之断开（留成热页的只摘下）
    // 旧页面马上移除（它在 pagehide 里存崩溃缓冲、试最后一次保存）。试过先藏起来、画出新页面后再移除：
    // 量下来新页面并没有更早出现（差别在误差以内，要存的 prepare-close 已经存过），旧页面却多活一会儿，
    // 占着一条连接（它的 EventSource；同一个地址最多 6 条），新页面的编辑器模块少一条连接下载。留着的除外（见上「热页」）
    if (kept) void conn.command('wake');
    if (old && keep) warmUp(old);
    else old?.frame.remove();
    if (!hadFocus && !holding) focusBack(frame, left ?? back);
    else if (!elsewhere && isFocus() && document.activeElement !== frame) frame.focus();
  }

  // 显示着的页面请重新显示：后台再载入同一份。live：旧页面这期间照样能操作（分屏里跟着的那一栏：读者按下、打的字进它自己的框，换上时交给新页面，
  // src/editor/page/split-follow.mjs），不设 inert；不然 inert（它已经不再保存）。keys：编辑页都这样（读者停一下它就请重新显示，读者可能正好接着打：
  // 以前 inert 的这 0.3 到 2 秒里打的字没有了，也不说），只是下一页一开始就写
  function again(live = false, keys = false) {
    const page = shown!;
    const hadFocus = next ? next.hadFocus : document.activeElement === page.frame;
    if (next) drop(next);
    page.frame.inert = !live && !keys;
    try {
      const win = page.frame.contentWindow;
      if (win && !page.asked) page.asked = { x: Math.round(win.scrollX), y: Math.round(win.scrollY) };
    } catch { /* 不同源：不转滚轮 */ }
    next = load(page.slug, hadFocus, page.frame.title);
    if (!page.frame.inert) leaveKeys(next.frame);
    // 读者在旧页面里按下、打的字要交给这一页：它一开始就跟着（不先写），等工作台叫它写（state/splitHand.ts：照那一次交接，先等另一栏刚写的
    // 消息、取进，再放这些字），不然它连上时文件可能还没有另一栏在途的那一次写，字放进旧的那一段，成了和那一次写的冲突
    if (live) next.frame.setAttribute('data-split-role', 'follow');
  }

  // 旧页面还在接读者打的字（live、keys）：后台的那一页恢复光标时不把键盘拿过去（拿过去的话，接着打的字先进了它，旧页面收下的字后到，次序就倒了，
  // 输入法拼着的词也断了）；换上时才给它（swap），旧页面的字随着交给它，光标、那些字、接着打的字依次排好（editor.mjs startFollow）
  const leaveKeys = (frame: HTMLIFrameElement) => frame.setAttribute('data-no-focus', '');

  // 某个页面请工作台重新显示它（live、keys：见 again）
  function reload(frame: HTMLIFrameElement, live = false, keys = false) {
    if (disposed) return;
    // 热页的文件变了、它要重新显示（还没歇下时）：丢掉，回到它时重新载入
    const kept = warm.find(page => page.frame === frame);
    if (kept) { dropWarm(kept); return; }
    if (shown?.frame === frame) {
      asked = true;
      if (!next || next.slug === shown.slug) again(live, keys); // 正在换到另一份时不理它：它就要移除了
    } else if (next?.frame === frame) {
      // 还在后台载入的那个：再载入一次
      const { slug, hadFocus } = next;
      drop(next);
      next = load(slug, hadFocus, frame.title);
      if (asked && shown?.slug === slug && !shown.frame.inert) leaveKeys(next.frame);
    }
  }

  /**
   * 什么都不显示（打开的是扩展的条目：网页）：后台在载入的丢掉；显示着的页面马上看不见、不能操作（叠在原位置，data-pending），
   * 等它回答了 prepare-close（navigation.ts 的 goTo 已经发了：还在等的修改存好）再移除，会话随之断开。
   * 这期间又回到一份文档时，那一份重新载入（第一个页面的样子），旧的照样等回答了再移除
   */
  function clear() {
    if (next) { drop(next, { rewarm: true }); next = null; }
    if (!shown) return;
    const [old, stopped] = [shown, asked];
    shown = null;
    asked = false;
    old.frame.inert = true;
    old.frame.setAttribute('data-pending', '');
    placeToast();
    resayUnsaved();
    void left(old.conn).then(() => {
      // 看的是网页、信息页：离开的这一页也留着（这期间又打开了它的，那一页是重新载入的，不留第二份）
      const keep = shown?.slug !== old.slug && next?.slug !== old.slug && keepsPage(old, NONE, stopped);
      if (paneConnection(pane) === old.conn) detachSession(keyEntry(old.slug), { pane, keep });
      else if (!keep) old.conn.dispose();
      if (keep) warmUp(old);
      else old.frame.remove();
    });
  }

  /**
   * 第一个页面：直接显示，边载入边显示；工作台自己重新显示的那一页（kept）在后台载入，回到读者的位置、画好再显示（见上）；
   * 回到读者离开它时那里的（left：中间显示的是扩展的条目）也在后台载入，画出来就放好、显示（和换上一样）
   */
  function showFirst(slug: string, left: LeftView | null, kept = false) {
    const frame = makeFrame(slug, kept || Boolean(left), view.dataset.title ?? '', left);
    if (!isFocus()) frame.setAttribute('data-no-focus', ''); // 分屏恢复时的另一栏：它自己恢复光标时不把键盘拿过去
    if (kept || left) {
      frame.setAttribute('data-no-focus', ''); // 光标等焦点回到页面时再回来
      revealTimer = window.setTimeout(() => reveal(frame), SWAP_TIMEOUT);
    }
    shown = { slug, frame, conn: connect(slug, frame), view: left };
    if (left) revealWatch = watchDrawn(frame, () => reveal(frame));
    attachSession(keyEntry(slug), shown.conn, { pane });
  }

  /** 什么都没显示（信息页、网页）时回到一个热页：还是文件现在的样子就显示它，不然照第一个页面重新载入 */
  function showWarm(page: Page, left: LeftView) {
    takeWarm(page);
    const { slug, frame, conn } = page;
    shown = { slug, frame, conn, view: null, resting: page.resting };
    attachSession(keyEntry(slug), conn, { pane });
    void stillFresh(page).then(fresh => {
      if (shown?.frame !== frame || disposed) return; // 又换走了：它在换上别的那一刻照旧留着或移除
      if (!fresh) {
        shown = null;
        detachSession(keyEntry(slug), { pane });
        frame.remove();
        showFirst(slug, left);
        return;
      }
      unfreeze(frame, left);
      frame.removeAttribute('data-pending');
      frame.inert = Boolean(next); // 正在换到另一份
      void conn.command('wake');
      placeToast();
      focusBack(frame, left);
    });
  }

  function apply() {
    const slug = wanted!;
    wanted = null;
    if (disposed) return;
    const kept = first && isFocus() && shownBefore(DOC, navigationType()) === slug && keepLeft(slug);
    first = false;
    // 打开的是同一个文件的另一种视图（源码）：留着的文档视图不要了，读者的字从这里起由那一种视图写（shared/handover.mjs），回来时按交接重新载入
    for (const page of warm.filter(each => each.slug !== slug && each.slug === keyEntry(slug))) dropWarm(page);
    if (ahead && (ahead.slug !== slug || !shown)) dropAhead(); // 按下的是别的一行，或者没有可以叠在下面的页面
    if (slug === NONE) { clear(); return; }
    if (!shown) {
      const left = kept ? null : recallHere(slug);
      const warmed = warm.find(page => page.slug === slug);
      if (warmed && left) showWarm(warmed, left);
      else {
        if (warmed) dropWarm(warmed); // 该从头开始
        showFirst(slug, left, kept);
      }
      return;
    }
    if (next?.slug === slug) return; // 已经在后台载入它
    if (slug === shown.slug) {
      // 点回显示着的那份：后台的丢掉（换回来的热页回到热页里），它恢复可以操作（换走期间请过重新显示的，现在再载入）
      if (next) { drop(next, { rewarm: true }); next = null; }
      if (asked) again();
      else shown.frame.inert = false;
      resayUnsaved();
      return;
    }
    if (next) { drop(next, { rewarm: true }); next = null; }
    shown.frame.inert = true;
    // 回到一个热页：它已经画好，文件没变过、旧页面回答了 prepare-close 就换上（backWhenFresh），不重新载入
    const left = recallHere(slug);
    const back = warm.find(page => page.slug === slug);
    if (back && left) {
      next = warmBack(back, left);
      void backWhenFresh(next);
      resayUnsaved();
      return;
    }
    if (back) dropWarm(back); // 该从头开始（recall.ts）：重新载入
    next = load(slug, false, view.dataset.title ?? '', left);
    resayUnsaved();
  }

  // 读者在一行上按下了（state/ahead.ts）：先载入它；松开成了点击，apply 用它，不然 release 丢掉。
  // 按文件认，不按键认：同一个文件的另一种视图（源码）正显示着、正在换上时不先载入，那里刚打的字还没写进文件，先载入的是没有这些字的旧正文；
  // 等点击照换视图的交接走（字交出来了才载入，takeHand）
  const unpress = holdPresser(pane, {
    press(slug) {
      dropAhead();
      if (disposed || !shown || splitStore.get().other || [shown, next, ...warm].some(page => page && fileOfKey(page.slug) === fileOfKey(slug))) return;
      const frame = makeFrame(slug, true, view.dataset.title ?? '', null, true);
      ahead = { slug, frame, conn: connect(slug, frame) };
    },
    release: dropAhead,
    has: slug => [shown, next, ahead, ...warm].some(page => page?.slug === slug),
  });

  // 读者离开显示着的那一页（打开的换成了别的）：在哪里记下（recall.ts）。在打开的一换就读，在 show 之前：打开网页链接时报告区
  // 跟着就藏起来（.off），藏起来的页面读不出它滚到了哪里。后台已经在载入另一份的，读者离开它时记过了
  // 分屏时只有焦点栏的打开换了才是读者离开了它（换焦点时 splitStore 先换，离开焦点的那一栏这时已经不是焦点栏，不记）
  let opened = keyOf(navStore.get().current);
  const unsubNav = navStore.subscribe(() => {
    if (!isFocus()) return;
    const key = keyOf(navStore.get().current);
    if (key === opened) return;
    opened = key;
    if (shown && key !== shown.slug && (!next || next.slug === shown.slug)) leftPage(shown.slug, viewOf(shown));
  });

  const unsubTheme = themeStore.subscribe(() => {
    if (shown) void shown.conn.command('theme', { theme: theme() });
    if (next) void next.conn.command('theme', { theme: theme() });
    for (const page of warm) void page.conn.command('theme', { theme: theme() });
  });
  // 文件不在了、改名移动了：它的热页丢掉
  const unsubListed = workspaceStore.subscribe(trimWarm);
  // 进了分屏：不留热页（warmBudget 0），已有的丢掉
  // 这一页正在后台重新载入、原来拿着键盘，这时焦点换到了另一栏：它恢复光标时不把键盘拿过去（焦点又回来了，换上时照样给它，swap）
  // 进出分屏：页面转来的快捷键多出（少了）Ctrl/⌘+1、Ctrl/⌘+2，每个页面再告诉一次（keysToTell）
  let splitKeys = splitStore.get().other !== null;
  const unsubSplit = splitStore.subscribe(() => {
    if (splitStore.get().other) dropAhead();
    fitWarm();
    if (next?.hadFocus && !isFocus()) next.frame.setAttribute('data-no-focus', '');
    const now = splitStore.get().other !== null;
    if (now === splitKeys) return;
    splitKeys = now;
    for (const page of [shown, next, ...warm]) if (page) void page.conn.command('keys', keysToTell());
  });
  // 报告页里开着详情卡片时，工作台的侧栏和顶栏也是它的背景（cards.ts）
  const unwatchCards = watchCards(view, pane);
  // 报告页里多维表格的记录详情在侧边打开时，它的工具栏画在顶栏这一条里（band.ts）
  const unwatchBand = watchBand(view);

  // 报告页上报的标题或页面图标与列表不同（例如保存了新标题、换了图标）时，重新读取报告列表
  let lastSlug: string | null = null;
  let lastTitle: string | null = null;
  let lastIcon: string | null | undefined;
  const titled = paneStore(pane);
  const unsubTitle = titled.subscribe(() => {
    const s = titled.get();
    if (!shown || s.slug !== shown.slug || isPageKey(s.slug) || !s.connected || s.flags.pending || typeof s.title !== 'string') return;
    if (s.slug !== lastSlug) { lastSlug = s.slug; lastTitle = null; lastIcon = undefined; }
    if (s.title === lastTitle && s.icon === lastIcon) return;
    lastTitle = s.title;
    lastIcon = s.icon;
    const listed = workspaceStore.get().reports[s.slug];
    if ((s.title || t('未命名文档')) !== reportTitle(listed) || (s.icon !== undefined && (s.icon ?? undefined) !== listed?.icon)) void refreshWorkspace();
  });

  return {
    /** 显示这份报告（下一个微任务里办，见上）；null：什么都不显示（clear） */
    show(slug: string | null) {
      if (wanted === null) queueMicrotask(apply);
      wanted = slug ?? NONE;
    },
    /** 这份报告的 iframe 改标题（显示着的、后台载入的） */
    title(slug: string, title: string) {
      for (const page of [shown, next]) if (page?.slug === slug) page.frame.title = title;
    },
    dispose() {
      disposed = true;
      resayUnsaved(); // 收起分屏的一侧：左下方的卡片跟着没了
      // 报告区拆掉时显示着的那一页：再建起来时重新显示它（显示着的页面随后移除，在 pagehide 里记下读者的位置）
      if (shown && isFocus()) leaveShown(shown.slug, DOC, viteReloads());
      window.removeEventListener('pagehide', leaving);
      clearTimeout(revealTimer);
      revealWatch();
      view.removeEventListener('wheel', forwardWheel);
      unsubNav();
      unsubTheme();
      unpress();
      dropAhead();
      unsubListed();
      unsubSplit();
      unsubTitle();
      for (const page of [...warm]) dropWarm(page);
      unwatchCards();
      unwatchBand();
      if (next) drop(next);
      next = null;
      if (shown) detachSession(keyEntry(shown.slug), { pane });
      shown = null;
      placeToast();
      view.replaceChildren();
    },
  };
}

/** show 里「什么都不显示」的写法（slug 和 @<slug> 都不会是空的） */
const NONE = '';
/** 打开着的在报告区里的键（文档的条目、自定义页的 @<slug>）；扩展的条目、什么都没有：NONE */
const keyOf = (current: ReturnType<typeof navStore.get>['current']) => (current?.kind === 'page' ? pageKey(current.slug) : current?.kind === 'document' ? tabKey(current) : NONE);

function ReportFrame({ pane, slug, title }: { pane: PaneId; slug: string | null; title: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const frames = useRef<ReturnType<typeof createFrames> | null>(null);

  // 槽号在挂上时定下（PaneView 的 key 就是槽号，换不了）
  useLayoutEffect(() => {
    const controller = createFrames(ref.current!, { pane });
    frames.current = controller;
    return () => {
      controller.dispose();
      if (frames.current === controller) frames.current = null;
    };
  }, []);

  // iframe 的标题随报告标题变（新建的 iframe 读 data-title）；先于 show，show 之后的微任务里建的就是新标题
  useLayoutEffect(() => {
    ref.current!.dataset.title = title;
    if (slug) frames.current?.title(slug, title);
  }, [slug, title]);

  useLayoutEffect(() => {
    frames.current?.show(slug);
  }, [slug]);

  return <div ref={ref} className={cls('report-view', !slug && 'off')} data-title={title} data-pane={pane} />;
}

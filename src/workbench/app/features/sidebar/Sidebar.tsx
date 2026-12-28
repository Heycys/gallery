import { ExtensionSlot } from '../extensions/runtime';
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../../components/Icon';
import { choose } from '../../components/Dialog';
import { toast } from '../../components/Toast';
import { closePopover } from '../../components/Popover';
import { devicePx, usePixelRatio } from '../../lib/devicePixels';
import { pushLayer } from '../../lib/layers';
import { useStore } from '../../lib/store';
import { cls, IS_MAC, MOD } from '../../lib/util';
import {
  cancelPeekTimer, filesDroppedOnSidebar, filesLeftSidebar, filesOverSidebar, leavePeekTrigger, scheduleHide, setExpanded, setMobileOpen, setSidebarWidth,
  showPeek, sidebarStore,
} from '../../state/sidebar';
import { THEMES, cycleTheme, nextTheme, themeOf, themeStore } from '../../state/theme';
import { sessionStore } from '../../session/sessionStore';
import { paneFrame } from '../../session/frames';
import { navStore, openCustomPage } from '../../state/navigation';
import { firstPage, workspaceStore } from '../../workspace/store';
import { newOrAddFolder } from './FolderForm';
import { openSearch } from '../search/SearchModal';
import { openSettings, settingsSection } from '../../state/settings';
import { behindSaid, copiesStore, reminderOf } from '../preferences/copies-state';
import { desktopApi, hasUpdate, installStore, requestInstall, updateStore } from '../preferences/update-check';
import { SidebarHead } from './SidebarHead';
import { SidebarTree } from './SidebarTree';
import { SidebarPicks } from './SidebarPicks';
import { onSidebarBlankMenu } from './blankMenu';
import { WebSidebarButton } from './WebSidebarButton';
import { desktopFrame } from '../../desktopFrame';
import './sidebar.css';
import { language, t } from '../../../../shared/i18n/index.mjs';

/**
 * 侧栏收起时，贴着窗口左边缘唤出它的感应条：平时宽一些（wide）；打开的报告页正文左边、连同编辑器给
 * 拖动手柄留的位置（报告页的 --ge-edge-room）离窗口左边很近时，收窄到剩下的空当，最窄 narrow；
 * 目录在右边占了位置、正文左边只剩手柄本身的位置时（margin.mjs 最少 52px），再窄到手柄左边为止
 * （手柄的位置左边还留着 breath 的空，editor/page/handle/index.mjs EDGE），最窄 least：
 * 免得伸手去拿手柄时唤出侧栏。
 */
const EDGE = { wide: 32, narrow: 8, least: 2, clear: 8, breath: 14 };
function edgeWidth(frame: HTMLIFrameElement | null | undefined): number {
  const doc = frame?.contentDocument;
  const page = doc?.querySelector('main.doc-page');
  if (!frame || !doc || !page) return EDGE.wide;
  const room = parseFloat(getComputedStyle(doc.documentElement).getPropertyValue('--ge-edge-room')) || 0;
  const free = frame.getBoundingClientRect().left + page.getBoundingClientRect().left - room;
  const handle = free + EDGE.breath; // 手柄左边离窗口左边
  return Math.round(Math.max(EDGE.least, Math.min(EDGE.wide, Math.max(free - EDGE.clear, Math.min(EDGE.narrow, handle)))));
}

/** 拖着的是系统的文件（浏览器自己的拖放；侧栏里拖一行是指针事件，不走这里） */
const carriesFiles = (e: ReactDragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
/** 拖动的事件落在收起时的左边缘那一条（edge）上，还是浮出的侧栏上；都不是 null */
const zoneOf = (target: EventTarget | null) => {
  const el = target instanceof Element ? target : null;
  return el?.closest('#sbEdge') ? 'edge' : el?.closest('#sidebar') ? 'sidebar' : null;
};

/**
 * 侧栏外壳。结构：
 * 容器（占位宽度，收起时宽度过渡到 0）→ 0 宽锚点 → 侧栏本体（固定 / 浮动 / 移动端抽屉三种形态）。
 * 头部（用户 2026-11-17 定的，2026-12-13 改）：开关、字标 Gallery 和行尾的「搜索」「新建」两个图标按钮一行，下面是自定义页的一行选项卡（SidebarHead：左右拖动排顺序）；
 * 浮动时第一行照旧在（新建在这一行），只是开关不显示（顶栏有自己的展开按钮）。
 * 添加文件夹… 在文件夹那一栏标题的 ··· 菜单里（SidebarTree.tsx）
 */
export function Sidebar() {
  const sb = useStore(sidebarStore);
  const home = useStore(workspaceStore, ws => firstPage(ws)?.slug ?? null);
  const webPage = useStore(navStore, nav => nav.current?.kind === 'extension');
  const collapsed = sb.mobile || !sb.expanded;
  const floating = !sb.mobile && !sb.expanded;
  const [scrolled, setScrolled] = useState(false);

  // 取整到物理像素：报告区 iframe 的左边就是它，落在半个像素上时详情卡片开着会在侧栏边上漏出一条亮线（lib/devicePixels.ts）。
  // 拖着调宽度时不取整（125% 下一档 4px，拖起来一跳一跳），松手后再取
  const ratio = usePixelRatio();
  const [resizing, setResizing] = useState(false);
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--sb-w', `${resizing ? sb.width : devicePx(sb.width, ratio)}px`);
  }, [sb.width, ratio, resizing]);

  // 收起时左边缘感应条的宽度：量当时显示着的报告页（重新显示时换过 iframe）；页面换了、连上了、
  // 报告区变了大小（侧栏收起的过渡、窗口缩放），都再量一次；报告页里正文挪了位置也再量（目录开关、
  // 拖目录的宽度、宽度停下后才排好的那一步：editor/page/margin.mjs 每次挪正文都在页面的 window 上
  // 发一个 resize，听着显示着的那一页；换上新页面时跟着换过去）
  const openSlug = useStore(sessionStore, s => s.slug);
  const connected = useStore(sessionStore, s => s.connected);
  const [edge, setEdge] = useState(EDGE.wide);
  useEffect(() => {
    if (!floating || webPage) return;
    const shown = () => paneFrame();
    let heard: Window | null = null;
    const measure = () => {
      const page = shown()?.contentWindow ?? null;
      if (page !== heard) {
        // 另一个源的在线网页听不了：量不到它的正文，感应条按宽的来
        try { heard?.removeEventListener('resize', measure); } catch { /* 另一个源 */ }
        heard = page;
        try { heard?.addEventListener('resize', measure); } catch { heard = null; }
      }
      setEdge(edgeWidth(shown()));
    };
    measure();
    const area = shown()?.parentElement;
    const observer = new ResizeObserver(measure);
    if (area) observer.observe(area);
    const swapped = new MutationObserver(measure);
    if (area) swapped.observe(area, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-pending'] });
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      swapped.disconnect();
      try { heard?.removeEventListener('resize', measure); } catch { /* 另一个源 */ }
      window.removeEventListener('resize', measure);
    };
  }, [floating, webPage, openSlug, connected]);

  // 移动端抽屉：Esc 关闭
  useEffect(() => (sb.mobile && sb.mobileOpen ? pushLayer(() => {
    setMobileOpen(false);
    focusExpandButton();
  }) : undefined), [sb.mobile, sb.mobileOpen]);

  // 键盘的焦点在侧栏的哪一行（文档树、扩展栏的条目，一栏的标题；头部自定义页的选项卡没有 ＋ ···，不在其中）上或里面：那一行标上 data-keys，它的 ＋ ··· 显出来，
  // Tab 走得到（sidebar.css）。只认键盘走到的（:focus-visible），点一下不算；焦点在这一行里挪（行 → ＋ → ···）时不摘，挪出去才摘
  useEffect(() => {
    const nav = document.getElementById('sidebar');
    if (!nav) return;
    const holder = (node: EventTarget | null) => (node instanceof Element ? node.closest<HTMLElement>('.row, .sec-head') : null);
    const onIn = (e: FocusEvent) => {
      const row = holder(e.target);
      if (row && (e.target as Element).matches(':focus-visible')) row.setAttribute('data-keys', '');
    };
    const onOut = (e: FocusEvent) => {
      const row = holder(e.target);
      if (row && !(e.relatedTarget instanceof Node && row.contains(e.relatedTarget))) row.removeAttribute('data-keys');
    };
    // 指针按在侧栏的一行、头部的选项卡或一栏的标题上（左键、中键、右键都算）：键盘留下的焦点先放掉。Esc 关掉菜单时焦点还给那一行，
    // Chrome 当它是键盘的（:focus-visible：选中的那一行蓝环，别的行灰底，data-keys 显出 ＋ ···）；接着用鼠标时焦点要是没换，这些就留着：
    // 双击的正是那一行（开成标签）时焦点本来就在它上面，中键按下挡住了默认动作（state/tabOpen.ts middleOpens）焦点不动，原来那一行和新选中的
    // 一行两行一起亮（2026-12-17 的视觉检查）。放掉以后按下照常：左键把焦点给点的那一行（指针给的，不画环），中键、右键照旧。改名框里的不放
    const onPress = (e: PointerEvent) => {
      const now = document.activeElement;
      if (!(now instanceof HTMLElement) || !nav.contains(now) || now.isContentEditable || now.matches('input, textarea')) return;
      if (!(e.target instanceof Element) || !e.target.closest('.row, .sb-tab, .sec-head')) return;
      if (now.matches(':focus-visible')) now.blur();
    };
    nav.addEventListener('focusin', onIn);
    nav.addEventListener('focusout', onOut);
    nav.addEventListener('pointerdown', onPress, true);
    return () => {
      nav.removeEventListener('focusin', onIn);
      nav.removeEventListener('focusout', onOut);
      nav.removeEventListener('pointerdown', onPress, true);
    };
  }, []);

  const navClass = cls(
    'sidebar',
    floating && 'floating',
    floating && sb.peek && 'peek',
    sb.mobile && 'mobile',
    sb.mobile && sb.mobileOpen && 'mobile-open',
  );

  // 侧栏收着时从系统拖着文件进来（0.5.2，docs/workbench.md「Files dropped into the sidebar」）：拖着文件碰到窗口左边缘那一条，侧栏浮出来，
  // 和光标停在那里一样快；在边缘和侧栏上它不收回（拖放期间页面收不到鼠标事件，:hover 不更新，hover 的那一套不管用，state/sidebar.ts filesOverSidebar）；
  // 出了侧栏、放下、取消以后照平常收回。落点本身（放进哪个文件夹）还是 useTreeFileDrop.ts 的。侧栏钉着、手机宽度、拖的不是文件时，什么都不变
  const onFilesOver = (e: ReactDragEvent) => {
    if (!floating || !carriesFiles(e)) return;
    const zone = zoneOf(e.target);
    if (zone) filesOverSidebar(zone === 'edge');
  };
  const onFilesLeave = (e: ReactDragEvent) => {
    // 不查 dataTransfer：取消（Esc）时发的 dragleave，有的浏览器里它是空的；没在撑着的时候 filesLeftSidebar 什么都不做
    if (!floating || !zoneOf(e.target)) return;
    // 在边缘和侧栏之间、侧栏里的元素之间挪，不算出去（拿不到 relatedTarget 的浏览器：下一次 dragover 又撑住，300ms 的收回等不到）
    if (!zoneOf(e.relatedTarget)) filesLeftSidebar();
  };
  const onFilesDrop = (e: ReactDragEvent) => {
    if (floating && carriesFiles(e) && zoneOf(e.target)) filesDroppedOnSidebar();
  };

  return (
    <aside className={cls('sb-container', collapsed && 'collapsed')} onDragEnter={onFilesOver} onDragOver={onFilesOver} onDragLeave={onFilesLeave} onDrop={onFilesDrop}>
      <div className={cls('sb-backdrop', sb.mobile && sb.mobileOpen && 'show')} onClick={() => setMobileOpen(false)} />
      {/* 收起时贴着窗口左边缘的感应条 */}
      {!webPage && <div className="sb-edge" id="sbEdge" style={{ width: edge }} onMouseEnter={() => showPeek()} onMouseLeave={leavePeekTrigger} />}
      {webPage && collapsed && !sb.mobileOpen && !desktopFrame && <WebSidebarButton />}
      <div className="sb-anchor">
        <nav
          id="sidebar"
          className={navClass}
          data-density={sb.density}
          aria-label={t('侧边栏')}
          onMouseEnter={() => { if (sidebarStore.get().peek) cancelPeekTimer(); }}
          onMouseLeave={() => scheduleHide()}
        >
          <div className="float-bg" />
          {/* 侧栏里空着的地方右键是 Gallery 的菜单（blankMenu.tsx：顶上一行、选项卡那一行、各栏之间、底部「设置」旁边都算；用户 2026-12-17 第 64 条） */}
          <div className="sb-inner" onContextMenu={onSidebarBlankMenu}>
            <div className={cls('sb-head', scrolled && 'scrolled')}>
              {/* 第一行：开关、字标 Gallery（衬线的名字）、行尾的「新建」（用户 2026-11-17 定的：开关还在最左，
                  图标和下面各行的图标在一条竖线上；新建从单独的一行挪到这里）。有自定义页时点字标进头部的第一个页，没有时它只是名字 */}
              <div className="sb-top">
                <button className="icon-btn sb-toggle" data-tip={t('关闭侧边栏')} data-sub={`${MOD}\\`} aria-label={t('关闭侧边栏')}
                  aria-controls="sidebar" aria-expanded="true" onClick={event => {
                    setExpanded(false, { fromClick: event.detail !== 0 });
                    if (!event.detail) focusExpandButton();
                  }}>
                  <Icon name="sidebar" />
                </button>
                {/* 字标：浏览器里和 Windows 的桌面版里都紧跟在开关后面（用户 2026-12-16：“win恢复gallery的文字logo”；这一行没有返回、前进按钮了，
                    desktopNav.ts）；macOS 的桌面版不显示（desktop-frame.css .desktop-darwin：红绿灯占了这一行的左边，“mac依然不加gallery logo”）。
                    有自定义页时它是个按钮（键盘也走得到）；没有时只是名字 */}
                {home
                  ? <button type="button" className="sb-brand home" onClick={() => void openCustomPage(home)}>Gallery</button>
                  : <span className="sb-brand">Gallery</span>}
                {/* 行尾的两个图标按钮（用户 2026-12-13：搜索变成图标按钮，放到「新建文档」的左边）：
                    搜索（提示里写着它的快捷键 Ctrl/⌘+K，shortcuts.ts），
                    新建：弹文档种类的菜单，选了才建在文件夹里（commands.ts newPlace、newDocPlace、newMenu.tsx documentKinds，MF-17），没有文件夹时打开「添加文件夹…」（FolderForm.tsx newOrAddFolder） */}
                <div className="sb-top-tools">
                  <button className="icon-btn sb-search" data-tip={t('搜索')} data-sub={`${MOD}K`} aria-label={t('搜索')} aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'} onClick={openSearch}>
                    <Icon name="search" />
                  </button>
                  <button className="icon-btn sb-new" data-tip={t('新建文档')} aria-label={t('新建文档')} onClick={e => newOrAddFolder(e.currentTarget)}>
                    <Icon name="composeNew" />
                  </button>
                </div>
              </div>
              {/* 自定义页：一行选项卡，按住左右拖动排顺序（SidebarHead） */}
              <SidebarHead />
            </div>
            <SidebarTree onScrolled={setScrolled} />
            {/* 多选时的选择条（「已选 N 项」「完成」，SidebarPicks.tsx；docs/workbench.md「Choosing several」） */}
            <SidebarPicks />
            <ExtensionSlot name="sidebar-footer" />
            <SidebarFoot />
          </div>
        </nav>
      </div>
      {!collapsed && <Resizer width={sb.width} onResizing={setResizing} />}
    </aside>
  );
}

async function confirmUpdate(latest: string) {
  const answer = await choose({
    title: t('Gallery {0} 已下载', latest),
    message: desktopApi()?.platform === 'darwin'
      ? t('现在重启即可完成更新，也可以等到下次启动 Gallery。')
      : t('现在重启 Gallery 以完成更新吗？'),
    actions: [{ id: 'later', label: t('稍后') }, { id: 'install', label: t('重启并更新'), primary: true }],
    cancelId: 'later',
  });
  if (answer !== 'install') return;
  // Ask for the exact version in the dialog. The shell checks it again and
  // lets the normal save/close flow veto the restart.
  const next = await requestInstall('install', latest);
  if (next?.phase === 'error' || !next || next.latest !== latest) {
    toast(next?.reason === 'integrity' ? t('安装包校验失败，已停止更新。') : t('未能完成更新，可以重试或从发布页安装。'), {
      tone: 'error', action: t('关于 Gallery'), onAction: () => openSettings('about'),
    });
  }
}

/** 设置和快速切换外观。离线、有新版本时的提示也留在入口。 */
function SidebarFoot() {
  const theme = useStore(themeStore, themeOf);
  const wsOpen = useStore(settingsSection, section => section !== null);
  const status = useStore(workspaceStore, w => w.status);
  const newer = useStore(updateStore, u => hasUpdate(u.result));
  const native = desktopApi()?.installUpdate;
  const phase = useStore(installStore, state => state?.phase);
  const latest = useStore(installStore, state => state?.latest);
  const ready = native && phase === 'ready' && latest;
  const offer = newer && (!native || phase === 'manual' || phase === 'error' || phase === 'idle');
  // 命令行那份比桌面版旧：有更新可装时让给它（两个都进关于 Gallery，那里两件事都写着）
  const behind = useStore(copiesStore, reminderOf);
  return (
    <div className="sb-foot">
      <button className={cls('ws-btn', wsOpen && 'menu-open')} aria-haspopup="dialog" aria-expanded={wsOpen} aria-keyshortcuts={IS_MAC ? 'Meta+,' : 'Control+,'}
        data-tip={t('设置')} data-sub={`${MOD},`}
        onClick={e => { closePopover(); e.currentTarget.focus({ preventScroll: true }); openSettings(); }}>
        <Icon name="settings" />
        <span className="ws-name">{t('设置')}</span>
        {status !== 'ready' && <span className={cls('ws-dot', status)} data-tip={status === 'loading' ? t('正在连接本地服务') : t('没有连上本地服务')} />}
      </button>
      {ready && (
        <button type="button" className="icon-btn ws-update-ready" aria-haspopup="dialog"
          data-tip={t('Gallery {0} 已下载', ready)} aria-label={t('Gallery {0} 已下载', ready)}
          onClick={e => { closePopover(); e.currentTarget.focus({ preventScroll: true }); void confirmUpdate(ready); }}>
          <Icon name="download" />
        </button>
      )}
      {status === 'ready' && offer && (
        <button type="button" className="ws-update" aria-haspopup="dialog" aria-label={t('有新版本')}
          onClick={e => { closePopover(); e.currentTarget.focus({ preventScroll: true }); openSettings('about'); }}>
          {language === 'en' ? t('更新') : t('有新版本')}
        </button>
      )}
      {status === 'ready' && !ready && !offer && behind && (
        <button type="button" className="icon-btn ws-copies" aria-haspopup="dialog"
          data-tip={behindSaid(behind)} data-sub={t('点开后可以一键同步')} aria-label={behindSaid(behind)}
          onClick={e => { closePopover(); e.currentTarget.focus({ preventScroll: true }); openSettings('about'); }}>
          <Icon name="update" />
        </button>
      )}
      <button className="icon-btn" data-tip={t('外观：{0}', THEMES[theme].label)} data-sub={t('点击切换为{0}', THEMES[nextTheme(theme)].label)} aria-label={t('切换主题')} onClick={cycleTheme}>
        <Icon name={THEMES[theme].icon} />
      </button>
    </div>
  );
}

function focusExpandButton() {
  requestAnimationFrame(() => document.getElementById('tbMenu')?.focus({ preventScroll: true }));
}

/** 拖动调整宽度（SIDEBAR_MIN–SIDEBAR_MAX：216–480px）；没有移动就松开 = 收起侧栏。onResizing：拖着的时候 true。线显出来靠它自己的 .on：body.resizing 分屏的分隔线拖动时也有 */
function Resizer({ width, onResizing }: { width: number; onResizing: (on: boolean) => void }) {
  const startRef = useRef<{ x: number; w: number; moved: boolean } | null>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 合成事件没有真实 pointerId */ }
    startRef.current = { x: e.clientX, w: width, moved: false };
    e.currentTarget.classList.add('on');
    document.body.classList.add('resizing');
    onResizing(true);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (!s.moved && Math.abs(dx) < 3) return;
    s.moved = true;
    setSidebarWidth(s.w + dx);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = startRef.current;
    startRef.current = null;
    e.currentTarget.classList.remove('on');
    document.body.classList.remove('resizing');
    onResizing(false);
    if (s && !s.moved) setExpanded(false);
  };

  return (
    <div
      className="sb-resizer"
      data-tip={t('拖动调整宽度')}
      data-sub={t('点击收起侧边栏')}
      data-tip-pos="cursor"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    />
  );
}

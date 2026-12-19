import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react';
import { Icon, PageIcon } from '../../components/Icon';
import { closePopover, openMenu, usePopoverOwner } from '../../components/Popover';
import { useRowDrag } from '../../lib/rowDrag';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { currentPage, navStore, openCustomPage, openOwnTab } from '../../state/navigation';
import { clickIntent, middleOpens, ownTabOnDoubleClick } from '../../state/tabOpen';
import { holdPeek } from '../../state/sidebar';
import { updatesStore } from '../../state/updates';
import { changeIcon, createCustomPage, renameCustomPage } from '../../workspace/commands';
import { pageTitle, setHead, workspaceStore } from '../../workspace/store';
import type { PageMeta } from '../../workspace/types';
import { pageMenuEntries } from './reportMenus';
import { RenameInput, renameOnF2, secondClick, startRename, useRenaming } from './RenameInput';
import { openIconPicker, useIconPicking } from './iconPicker';
import { headPage, movedInHead } from '../../../../shared/sidebar-head.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/** 选项卡之间的空（sidebar.css .sb-tabs 的 gap：多维表格切换视图那一排的 2px） */
const GAP = 2;
/**
 * macOS 上浮出的侧栏把搜索、新建并进选项卡那一行时，选项卡让给它们的宽（desktop-frame.css 的 margin-right：两个按钮 58px、离右边 6px，再空 6px）。
 * 只有停靠时这一行放得下的那几个选项卡、让出这么宽以后照样放得下，才并成一行（.sb-tabs 的 data-one-row）：不然浮出比停靠少显示一页
 * （2026-12-17 视觉检查：270px 时停靠显示「首页 · 周报汇总 · ···」，并成一行后只剩「首页 · ···」），这时照旧两行，和 Windows 一样
 */
const BESIDE_TOOLS = 70;

/**
 * 新建页面之后改它的标题：在它的选项卡上改。新建的页已经打开，打开着的那一页总在这一行里（fitTabs），不会在「更多页面」里
 */
export function renameNewPage(slug: string) {
  startRename(slug, 'page');
}

/**
 * 一行放得下哪几个选项卡（下标，按 head 的顺序）。widths：每个选项卡不压缩时的宽度；room：这一行的宽度；more：「更多页面」按钮的宽度；
 * open：打开着的那一页的下标（-1：打开的不是自定义页）。都放得下就全放；放不下时末尾留出「更多页面」的地方，从头往后放，
 * 第一个放不下的起都收进「更多页面」（不跳过宽的去放后面窄的：顺序一眼看得出）；打开着的那一页一直在这一行里（先给它留出地方，
 * 它排在后面时就接在放得下的那几个后面）。一个都放不下时至少放一个（打开着的那个，没有就是第一个），由样式在末尾收住它的名字
 */
export function fitTabs(widths: number[], room: number, more: number, open: number): number[] {
  const span = (list: number[]) => list.reduce((sum, at) => sum + widths[at], 0) + GAP * Math.max(0, list.length - 1);
  const all = widths.map((_, at) => at);
  if (span(all) <= room + 0.5) return all;
  const left = room - more - GAP;
  const kept = open >= 0 && open < widths.length ? [open] : [];
  const shown: number[] = [];
  for (const at of all) {
    if (at === open) continue;
    if (span([...shown, at, ...kept]) > left + 0.5) break;
    shown.push(at);
  }
  const out = [...shown, ...kept].sort((a, b) => a - b);
  return out.length ? out : all.slice(0, 1);
}

/**
 * 侧栏头部的自定义页（2026-11-09 用户：首页这些都可以按住拖动排序，但不能有子项；2026-12-13 用户：「首页」按钮变成像「选项卡」组件或
 * 多维表格顶部的 sheet 切换按钮一样，都在这一行里面显示，可以按住拖动左右排序）：每个自定义页（src/shared/pages.mjs）是同一行里的一个选项卡，
 * 样子和手感照「选项卡」块的标签（kit 的 sheets.js、styles/sheets.css）和多维表格切换视图的那一排（kit 的 database/app.js）：
 * 灰字、没有底，指针移上浅灰，打开着的那一个深色字、灰底；点一个没打开的 = 打开它；点打开着的那一个 = 在它下面打开它的菜单，再点一下关上；
 * 右键哪一个都是它的菜单（摆在指针处，不先打开那一页：侧栏里打开一页要换掉右边整页，和文档树的条目一样右键只出菜单）；双击 = 开成它自己的标签（用户 2026-12-17 第 56 条），改名是 F2 和菜单里的「重命名」；
 * 没有悬停时的 ···，图标也不是单独的按钮（那两处都这样），换图标在菜单里（pageMenuEntries 的「更换图标」，选择器开在选项卡的图标下面）。
 * 按 head 的顺序（shared/sidebar-head.mjs：读者拖出来的顺序记在工作区的目录文件里，每个浏览器都一样；没排过的页按 gallery.json 的
 * pages.order、再按标题排在后面）。新建、搜索原来是这一列里的行，2026-11-17 起不是了（都在第一行的行尾：Sidebar.tsx），它们在 head 里的键照旧留着、这里跳过。
 * 放不下时（侧栏窄、页多）末尾一个「更多页面」按钮（···），放不下的那几个在它的菜单里；打开着的那一页一直在这一行里（fitTabs：量每个选项卡的宽度，
 * 用一份看不见的 .sb-tabs-measure；并成一行放不下停靠时那几个就不并：data-one-row，BESIDE_TOOLS）。按住一个选项卡左右拖动（useHeadDnd）：它自己只沿这一行横着走，别的让位，松开滑到位
 * （和「选项卡」块、多维表格顶部的 sheet 标签一样），文档树的条目也拖不进来，这几个选项卡也拖不进文档树。
 */
export function SidebarHead() {
  const head = useStore(workspaceStore, ws => ws.head);
  const pages = useStore(workspaceStore, ws => ws.pages);
  const open = useStore(navStore, currentPage);
  const unseen = useStore(updatesStore);
  const moreOpen = usePopoverOwner('pages-more');
  const boxRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  // 头部的自定义页，按 head 的顺序；head 里的 new、search 不是选项卡（键照旧留在目录文件里，这里跳过）
  const listed: { key: string; page: PageMeta }[] = [];
  for (const key of head) {
    const slug = headPage(key);
    const page = slug === null ? undefined : pages.find(one => one.slug === slug);
    if (page) listed.push({ key, page });
  }
  const updated = (page: PageMeta) => page.slug !== open && Boolean(unseen[`@${page.slug}`]);
  const openAt = listed.findIndex(one => one.page.slug === open);
  // 这一行放得下的那几个（键）：每次画完量一遍（下面的 useLayoutEffect），没量过时全放；打开着的那一页不管量没量过都在
  const [fit, setFit] = useState<string[] | null>(null);
  // 搜索、新建能不能并进这一行（只在 macOS 浮出时用得上：desktop-frame.css）：停靠时放得下的，让出 BESIDE_TOOLS 以后一个不少
  const [oneRow, setOneRow] = useState(true);
  const shown = fit ? listed.filter(one => fit.includes(one.key) || one.page.slug === open) : listed;
  const rest = listed.filter(one => !shown.includes(one));
  // 侧栏变宽变窄、字体加载完、名字改了：量的那一份的大小变了，再量一遍
  const [, remeasure] = useState(0);
  useEffect(() => {
    const box = boxRef.current, row = measureRef.current;
    if (!box || !row) return;
    const observer = new ResizeObserver(() => remeasure(n => n + 1));
    observer.observe(box);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const box = boxRef.current, row = measureRef.current;
    if (!box || !row) return;
    const widths = [...row.querySelectorAll<HTMLElement>(':scope > .sb-tab')].map(el => el.getBoundingClientRect().width);
    if (widths.length !== listed.length) return;
    const more = row.querySelector<HTMLElement>(':scope > .sb-more-pages')?.getBoundingClientRect().width ?? 30;
    const picked = fitTabs(widths, box.clientWidth, more, openAt).map(at => listed[at].key);
    const next = picked.length === listed.length ? null : picked;
    setFit(prev => ((prev?.join('\n') ?? null) === (next?.join('\n') ?? null) ? prev : next));
    // 这一行整宽（并成一行时让出的右边也算上）放得下的，和让出以后放得下的：一样多才并。整宽不跟着并不并变，所以不会来回跳
    const whole = box.clientWidth + (parseFloat(getComputedStyle(box).marginRight) || 0);
    const docked = fitTabs(widths, whole, more, openAt).join(',');
    setOneRow(docked === fitTabs(widths, whole - BESIDE_TOOLS, more, openAt).join(','));
  });
  useHeadDnd(boxRef, head, shown.map(one => one.key));
  const showMore = (e: MouseEvent<HTMLButtonElement>) => openMenu(e.currentTarget, rest.map(({ page }) => ({
    key: page.slug,
    icon: <span className="pg-icon"><PageIcon icon={page.icon} fallback={page.slug === 'home' ? 'home' : 'board'} /></span>,
    label: pageTitle(page),
    onSelect: () => void openCustomPage(page.slug),
  })), { placement: 'bottom-end', ownerKey: 'pages-more' });
  return (
    <div className="sb-tabs" ref={boxRef} data-one-row={oneRow ? '' : undefined}>
      {shown.map(({ key, page }) => <PageTab key={key} headKey={key} page={page} selected={page.slug === open} updated={updated(page)} />)}
      {rest.length > 0 && (
        <button className={cls('sb-more-pages', moreOpen && 'menu-open')} aria-haspopup="menu" aria-expanded={moreOpen} aria-label={t('更多页面')} data-tip={t('更多页面')} onClick={showMore}>
          <Icon name="more" />
          {rest.some(one => updated(one.page)) && <span className="sb-tab-new" role="img" aria-label={t('里面有页面刚被 Agent 更新')} />}
        </button>
      )}
      {/* 量宽度用的一份：每个选项卡不压缩时多宽，和「更多页面」按钮；看不见、不占地方、点不到，读屏也不读 */}
      <div className="sb-tabs-measure" aria-hidden="true">
        <div className="sb-tabs-measure-row" ref={measureRef}>
          {listed.map(({ key, page }) => (
            <span key={key} className="sb-tab">
              <span className="sb-tab-icon"><span className="pg-icon"><PageIcon icon={page.icon} fallback={page.slug === 'home' ? 'home' : 'board'} /></span></span>
              <span className="sb-tab-label">{pageTitle(page)}</span>
              {updated(page) && <span className="sb-tab-new" />}
            </span>
          ))}
          <span className="sb-more-pages" />
        </div>
      </div>
    </div>
  );
}

/**
 * 一个自定义页的选项卡：图标和名字；别人（Agent）刚改了、读者还没打开时名字后面一个蓝色圆点（.sb-tab-new，state/updates.ts），
 * 收在「更多页面」里的点在那个按钮上。点没打开的 = 打开；点打开着的 = 它的菜单（在它下面，再点一下关上）；键盘的回车、空格一样；Ctrl、⌘+点击和中键在这个窗口的新标签里打开（TB3，桌面版、浏览器版一样）；
 * 右键 = 它的菜单（在指针处）；双击 = 开成它自己的标签（state/tabOpen.ts ownTabOnDoubleClick；用户 2026-12-17 第 56 条，不再改名）；F2 = 改名（名字处换成改名框，框和名字一样宽、跟着字变宽）。菜单里的「更换图标」打开图标选择器，开在这个选项卡的图标下面
 * （写 page.json，只能是表情或图标，没有上传）
 */
function PageTab({ headKey, page, selected, updated }: { headKey: string; page: PageMeta; selected: boolean; updated: boolean }) {
  const ownerKey = `page:${page.slug}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const renaming = useRenaming(page.slug, 'page');
  const picking = useIconPicking(ownerKey);
  const title = pageTitle(page);
  const tabRef = useRef<HTMLDivElement>(null);
  // 名字有多宽（不在改名时每次画完记下）：改名框从这么宽起，选项卡不缩
  const labelWidth = useRef(0);
  useLayoutEffect(() => {
    const label = tabRef.current?.querySelector<HTMLElement>('.sb-tab-label');
    if (label) labelWidth.current = label.getBoundingClientRect().width;
  });
  const onChangeIcon = () => {
    const anchor = tabRef.current?.querySelector<HTMLElement>('.sb-tab-icon') ?? tabRef.current;
    if (!anchor) return;
    void openIconPicker({ anchor, owner: ownerKey, value: page.icon ?? null, pictures: false, onPick: value => void changeIcon({ kind: 'page', slug: page.slug }, value) });
  };
  const entries = () => pageMenuEntries(page.slug, {
    onRename: () => startRename(page.slug, 'page'),
    onChangeIcon,
    onNewPage: () => void createCustomPage(page.slug, renameNewPage),
  });
  // 按下一个选项卡：没打开的打开它；打开着的在它下面打开它的菜单（同一个再按一下关上：openMenu 的 ownerKey），用键盘的焦点进菜单的第一项
  const press = (tab: HTMLElement, keyboard = false) => {
    if (!selected) void openCustomPage(page.slug);
    else openMenu(tab, entries(), { placement: 'bottom-start', ownerKey, first: keyboard });
  };
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const style = renaming ? ({ '--rename-w': `${Math.ceil(labelWidth.current)}px` } as CSSProperties) : undefined;
  return (
    <div
      ref={tabRef}
      className={cls('sb-tab sb-page', selected && 'selected', (menuOpen || picking) && 'menu-open', picking && 'picking', renaming && 'renaming', updated && 'updated')}
      role="button"
      tabIndex={0}
      data-page={page.slug}
      data-head={headKey}
      aria-current={selected ? 'page' : undefined}
      aria-haspopup={selected ? 'menu' : undefined}
      aria-expanded={selected ? menuOpen : undefined}
      style={style}
      onClick={e => { if (renaming || secondClick(e)) return; const how = clickIntent(e); if (how !== 'replace') void openCustomPage(page.slug, { intent: how }); else press(e.currentTarget); }}
      {...middleOpens(how => { if (!renaming) void openCustomPage(page.slug, { intent: how }); })}
      onDoubleClick={e => { if (!renaming) ownTabOnDoubleClick(e, () => void openOwnTab({ kind: 'page', slug: page.slug })); }}
      onKeyDown={e => {
        if (renaming || e.target !== e.currentTarget) return;
        if (renameOnF2(e, () => { closePopover(); startRename(page.slug, 'page'); })) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); press(e.currentTarget, true); }
      }}
      onContextMenu={onContextMenu}
    >
      <span className="sb-tab-icon"><span className="pg-icon"><PageIcon icon={page.icon} fallback={page.slug === 'home' ? 'home' : 'board'} /></span></span>
      {renaming
        ? <RenameInput title={title} label={t('页面标题')} onSave={value => void renameCustomPage(page.slug, value)} />
        : <span className="sb-tab-label" data-tip-cut="">{title}</span>}
      {updated && !renaming && <span className="sb-tab-new" role="img" aria-label={t('刚被 Agent 更新')} />}
    </div>
  );
}

/**
 * 头部的拖动（只改顺序，记在工作区的目录文件里：setHead → POST head）。用户 2026-12-14：首页按钮拖动的时候上下没有限位，可以往外面拖，
 * 会误以为可以拖到下面；照「选项卡」块和多维表格顶部的 sheet 标签，只能水平移动（lib/rowDrag.ts，和顶栏的标签条一样）：按住一个选项卡移动 4px 起拖，
 * 它自己浮起来、只沿这一行横着跟着指针走（指针往上下走多远都不离开这一行），两头最多越过第一个、最后一个 6px，别的在它的前沿过了自己的中点时让位，
 * 松开各自滑到位（文档树的条目拖不进来，这几个选项卡也拖不进文档树：它们只在这一行里）。没有了跟着指针横竖走的影子和落点的竖线
 * （以前的那个影子：用户 2026-12-13 说过它闪到抓手下面，后来改成从选项卡原来的位置起跟着走，现在选项卡自己走）。
 * 放不下、收进「更多页面」的页照旧排在后面（target）；浮动的侧栏拖动时不收回（holdPeek）；Esc 取消；拖过之后的那一下点击不算；按在改名框上、
 * 正在改名的那一个上不拖。
 */
function useHeadDnd(boxRef: RefObject<HTMLDivElement | null>, head: string[], shown: string[]) {
  const state = useRef({ head, shown });
  state.current = { head, shown };
  // 放在 before 前面，换算成整个 head 里的位置：列出来的最后一个之后 = 紧跟它（后面收进「更多页面」的页照旧在后面）
  const target = (before: string | null) => {
    const { head: all, shown: listed } = state.current;
    if (before !== null) return before;
    const last = listed.at(-1);
    const next = last === undefined ? -1 : all.indexOf(last) + 1;
    return next > 0 && next < all.length ? all[next] : null;
  };
  useRowDrag(boxRef, {
    items: box => [...box.querySelectorAll<HTMLElement>(':scope > [data-head]')],
    pick: (target, box) => {
      if (target.closest('input, .row-rename')) return null;
      const tab = target.closest<HTMLElement>('[data-head]');
      return tab && tab.parentElement === box && !tab.classList.contains('renaming') ? tab : null;
    },
    keyOf: el => el.dataset.head ?? '',
    drop: (key, before) => {
      const { head: all } = state.current;
      const next = movedInHead(all, key, target(before));
      if (next.join('\n') !== all.join('\n')) void setHead(next);
    },
    lifted: () => {
      closePopover();
      return holdPeek();
    },
  });
}

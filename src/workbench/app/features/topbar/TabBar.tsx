import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { FileIcon, Icon, PageIcon, parentName } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, popoverStore } from '../../components/Popover';
import { useRowDrag } from '../../lib/rowDrag';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { closeOtherTabs, closeTab, extensionEntry, fileParts, moveTab, switchTab } from '../../state/navigation';
import { groupOf, paneOfTab, splitStore, type PaneId, type SplitState } from '../../state/split';
import { closeSide, openToSide, swapSides, toSide, unsplit } from '../../state/splitNav';
import { desktopWindow } from '../../state/tabOpen';
import { docTabs, tabKey, tabsStore, type Tab, type TabTarget } from '../../state/tabs';
import { closingStore } from '../../state/tabGuard';
import { movingStore, moveToWindow, openBrowserTab, openNewWindow, readyNewWindow, unreadyNewWindow } from '../../state/windowHandoff';
import { copyFolderPath, copyLoosePath, copyPagePath } from '../../workspace/commands';
import { tabFilesStore } from '../../state/tabFiles';
import type { TabFile } from '../../workspace/types';
import { updatesStore } from '../../state/updates';
import { pageOf, pageTitle, reportTitle, workspaceStore, type WorkspaceState } from '../../workspace/store';
import { FORMAT_ICONS, splitName } from '../sidebar/SidebarFolder';
import { iconOfFile } from '../preview/kinds';
import { useSessionIcon } from '../report/useSessionTitle';
import { useBarSessionStore } from './barPane';
import { sideFaceEntries } from './sideFaces';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';
import { projectBase } from '../../../../shared/workspace-address.mjs';
import { folderPictureUrl } from '../../../../shared/media.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import './tab-bar.css';

/**
 * 顶栏上的标签条（docs/workbench.md「Document tabs」；用户 2026-12-14：默认单页、显式多开，顶栏保持一行，右侧按钮不动）。
 * 窗口里只有一个标签时没有它，顶栏和以前一模一样；开着两个以上时，顶栏左边的面包屑和保存状态换成它（Topbar.tsx），
 * 顶栏仍是一行 44px，右边的按钮照旧、作用于活动的那一个。桌面版、浏览器版一样（浏览器版从用户 2026-12-17 第 46 条起：按需出现；
 * 浏览器的 Ctrl+T、W、Tab、1–9 照旧归浏览器，这里的标签靠点、右键菜单、中键和 ×，state/tabOpen.ts）。
 * - 一个标签：类型图标（侧栏那一行的：设了的图标，没设是格式的图标）、名字（和侧栏那一行一样：文件名，Gallery 文档不带 .html，别的扩展名淡一点；
 *   不用页面上报的标题：不然换到它时名字跟着变）、
 *   重名时淡淡的上级目录（够分开的最少几级）、状态的点、关闭（×：活动的和指针在上面的才显示，位置一直留着，名字不挪）。
 *   悬停的提示是全名和完整路径。点它换过去（switchTab），点活动的那个回到页面顶上（和面包屑一样），中键或 × 关掉（closeTab：
 *   关的不是活动的就不换正文）。
 * - 点：活动的照会话状态（保存冲突红、离线橙、等着存的灰，和原来顶栏上的字一样缓过：Topbar.tsx useSteadyBadge），别的标签照它离开时的回执
 *   （state/tabs.ts noteLeft：只在这个浏览器里橙，有卡片、没存住红），没有这些时别人改过、读者还没看的蓝点（state/updates.ts）。
 * - 放不下时：标签不缩（各按名字的宽，最宽 200），整条横着滚（触控板横滑、Shift+滚轮，竖着的滚轮也横着滚），没有滚动条、也没有别的按钮；
 *   被挡住的那一边有一道窄的渐隐（18px，和「选项卡」块、多维表格顶部的 sheet 标签一样：tab-bar.css），滚到头就没有，渐隐下的标签照样能点；
 *   活动的那个总滚进看得见的地方，也在渐隐之外。
 * - 按住一个标签左右拖动排顺序（用户 2026-12-14：像「选项卡」块和多维表格顶部的 sheet 标签一样；lib/rowDrag.ts）：移动 4px 起拖，
 *   它浮起来、只在这一行里横着跟着指针走（两头最多越过 6px），经过的让位，松开各自滑到位；顺序改在标签里（state/navigation.ts moveTab），
 *   活动的不变，Ctrl+Tab 的循环、留到下一次的标签（state/tabSession.ts）跟着新顺序；拖过之后的那一下点击不换标签，Esc 取消、滑回原位；
 *   放不下、横着滚时拖到两头自动滚。按在 × 上、正在改名的那一个上不拖；中键、× 关闭照旧。
 * - 拖出窗口（0.5.2，排查记录 5.4「将标签拖出当前窗口独立打开」）：拖着出了窗口，别的标签滑回原位、拿起的那个回到自己的位置淡下去（[data-leaving]），
 *   回到窗口里照常排序；在窗口外松开，标签移到另一个窗口（state/windowHandoff.ts moveToWindow：先存进文件，新窗口接管了才从这里关掉；交不出、没开成时
 *   留在这里，提示条说为什么）：桌面版是外壳在松开的那一点新开的一个主窗口（openNewWindow，小窗口里拖出来的也是主窗口），浏览器版是浏览器的新标签页
 *   （openBrowserTab；浏览器拦了时提示条带「在新标签页打开」）。拖到另一个 Gallery 窗口上松开也是新开一个，不并进那个窗口。分屏时一栏只剩一个标签也能拖出去。
 * - 桌面版的标题栏（desktop-frame.css）：标签不拖窗口，标签之间、标签条右边空着的地方照旧拖窗口；按着一个标签时（起拖前那几像素也算，
 *   到松开以后各自滑到位）整条标题栏不拖窗口（body.row-held），拖着标签移过标签之间、标签条右边的空白时窗口一点不动。
 * - 分屏（docs/workbench.md「Split view, the top bars」；用户 2026-12-18 第 88 条：“左右分屏的时候就是把顶栏也左右分屏了……每一个屏都没有多标签页的时候，就是正常的那种显示状态”）：
 *   两栏并排时每栏一条顶栏，各有各的标签条（pane：那一栏自己的标签，state/split.ts groupOf），两栏都有、只剩一个标签也有 ×（0.5.2，排查记录 5.3：原来第 88 条只有一个标签时是单栏的样子，
 *   那一栏没法直接关；关掉一栏的最后一个标签就退出分屏、另一栏占满），它显示着的那个是 .active（两栏各一个，样子一样，
 *   不给焦点栏另加记号）。折叠成一栏时看得见的只有焦点栏那一条，它照旧列出所有标签、标签条一直在：另一栏显示的是 .aside（常显淡淡的底，比 .active 浅一档；
 *   提示里说「显示在右侧」「显示在左侧」），不然藏着的那一栏的标签没处点。右键一个标签是 Gallery 的菜单卡片：在右侧打开（这个标签没显示在哪一栏时；
 *   分屏时开在不是焦点的那一栏，它在左边就说「在左侧打开」）、焦点栏的那个标签有「在右侧打开源码」这类（同一个文件的另一种视图并排，SV6：./sideFaces.ts）、
 *   交换两侧、关闭这一侧（它显示在某一栏时）、取消分屏（分屏时）、关闭标签页、关闭其他标签页、在新窗口中打开（只在桌面版；浏览器版原来的「在新标签页打开」，
 *   浏览器的新标签页，用户 2026-12-17 第 54 条以后拿掉了：网页版的新标签页指这个窗口的标签）、复制路径（copyPathEntry：和侧栏那一项一样；紧跟在
 *   「在新窗口中打开」下面，中间没有分隔线）。「在新窗口中打开」和拖出窗口是同一件事（0.5.2）：标签移过去（moveToWindow），不再两个窗口各开一份；
 *   最大化、全屏的窗口在一块屏幕上拖不出窗口外，靠它。「全部文件」里的文件（file）也有（hashOf 认它）。
 * - 找不到的（TB7，state/tabFiles.ts）：图标换成缺失的那一个、名字灰着；文档的名字和上级目录照服务器上次说的（重名照样分得开），提示里说为什么
 *   （在回收站里、文件夹从侧栏移除了……）。换到它时文档区说明（features/report/TabMissing.tsx）。
 */

/** 桌面版：标签移到外壳的一个主窗口（point：松手的那一点，不给照新开的窗口）；没移成时备着的那个窗口不要了 */
function toNewWindow(id: string, point?: { x: number; y: number }) {
  void moveToWindow(id, { open: openNewWindow(point) }).then(outcome => { if (outcome !== 'moved') unreadyNewWindow(true); });
}
/** 标签的右键菜单（ownerKey）开着的时候外壳备着一个窗口（0.5.4）：点「在新窗口中打开」时它已经在载入了；菜单关了就不要了（外壳再留几秒，正好够点了那一项的用） */
function readyWhileOpen(id: string, ownerKey: string) {
  void readyNewWindow(id);
  const stop = popoverStore.subscribe(() => {
    if (popoverStore.get()?.ownerKey === ownerKey) return;
    stop();
    // 点了「在新窗口中打开」的：菜单先关、再移（同一下点击里），备着的归那一次移动，这时已经没有要收的了
    setTimeout(unreadyNewWindow, 0);
  });
}

/**
 * 这一栏的标签（id），每栏一条标签条时（两栏并排，pane 给了）是那一栏自己的（state/split.ts groupOf）；单栏、折叠成一栏、不在哪一栏里时 null：所有标签
 */
function useOwnTabs(pane: PaneId | undefined): string[] | null {
  const tabs = useStore(tabsStore);
  const focus = useStore(splitStore, state => state.focus);
  const other = useStore(splitStore, state => state.other);
  const folded = useStore(splitStore, state => state.folded);
  if (!pane || !other || folded) return null;
  const split: SplitState = { focus, other, left: focus, ratio: 0.5, folded };
  return groupOf(split, tabs, pane);
}

/**
 * 顶栏换成标签条了没有（桌面版、浏览器版一样）：单栏时开着两个以上标签；两栏并排时（pane：这一条顶栏那一栏）两栏都是，不论那一栏有几个标签
 * （0.5.2：每一栏只剩一个标签也要有 ×，不然那一栏只能经右键菜单关；第 88 条原来只有一个标签时是单栏的样子）；折叠成一栏时一直是
 * （看得见的那一条要列出藏着的那一栏的标签）
 */
export function useTabbed(pane?: PaneId) {
  const many = useStore(tabsStore, state => state.tabs.length > 1);
  const split = useStore(splitStore, state => state.other !== null);
  const own = useOwnTabs(pane);
  if (own) return true;
  return many || split;
}

/** 活动标签的状态（Topbar.tsx 的保存状态：已保存不画点，等着存的灰，冲突、离线按它的颜色） */
export interface TabStatus { text: string; tone: 'muted' | 'warn' | 'danger'; kind: 'calm' | 'busy' | 'alert' }

/** 标签上的点 */
type Dot = { tone: 'busy' | 'warn' | 'danger' | 'new'; label: string };

/** 一个标签显示成什么 */
interface Shown {
  tab: Tab;
  /** 名字（不带扩展名的那部分） */
  name: string;
  /** 扩展名（.md）；Gallery 文档、自定义页没有 */
  ext: string;
  icon: ReactNode;
  /** 完整路径（文件夹里的文档），没有时 '' */
  path: string;
  /** 上级目录，从近到远，最后一级是文件夹那一栏的名字：重名时用 */
  dirs: string[];
  /** 列表里没有它（还没读到、文件不在了）：名字是记下的，图标灰着 */
  missing: boolean;
  /** 找不到的为什么（服务器说了的文档），提示里说 */
  gone?: string;
}

/** 找不到的文档为什么（和收藏里缺失的那一行的提示一样说） */
const goneSaid = (why: TabFile['why']) => (why === 'trashed' ? t('在回收站里') : why === 'folder' ? t('所在的文件夹已从侧栏移除') : why === 'away' ? t('所在的文件夹现在找不到') : t('文件不在原处了'));

/** 文件夹 id 里相对路径 rel 的完整路径（和 commands.ts 复制路径的一样） */
function pathOf(ws: WorkspaceState, id: string | undefined, rel: string | undefined) {
  const folder = id ? ws.folders[id] : undefined;
  if (!folder) return '';
  if (folder.loose) return folder.loose.file;
  const sep = folder.root.includes('\\') ? '\\' : '/';
  return rel ? [folder.root.replace(/[\\/]+$/, ''), ...rel.split('/')].join(sep) : folder.root;
}

/** 标签 tab 显示成什么；live 是活动的那一篇的页面上报的图标（换了还没读回列表时，undefined 是不知道）；files 是服务器说的文档标签的文件（state/tabFiles.ts） */
function describe(tab: Tab, ws: WorkspaceState, live: string | null | undefined, files: Record<string, TabFile> = {}): Shown {
  const { kind, slug } = tab.target;
  const missing = (name: string, icon: ReactNode): Shown => ({ tab, name: tab.title || name, ext: '', icon, path: '', dirs: [], missing: true });
  if (kind === 'page') {
    const page = pageOf(slug, ws);
    if (!page) return missing(slug, <Icon name="board" />);
    return { tab, name: pageTitle(page), ext: '', icon: <PageIcon icon={page.icon} fallback={page.slug === 'home' ? 'home' : 'board'} />, path: '', dirs: [], missing: false };
  }
  if (kind === 'extension') {
    const found = extensionEntry(slug, ws);
    if (!found) return missing(t('未命名页面'), <Icon name="page" />);
    return { tab, name: found.entry.title, ext: '', icon: <PageIcon icon={found.entry.icon ?? found.extension.icon} fallback="page" />, path: '', dirs: [found.extension.title].filter(Boolean), missing: false };
  }
  // 「全部文件」里一个文件的信息页（A4）、文件视图：真实的文件名，上级目录作区分，图标照它的种类（features/preview/kinds.ts iconOfFile）
  if (kind === 'file') {
    const { id, rel } = fileParts(slug);
    const [stem, ext] = splitName(rel.slice(rel.lastIndexOf('/') + 1));
    // 单独查看的一个文件（预览授权，媒体查看 P7）：上级目录是它所在的文件夹的名字，路径是它自己的；从侧栏移除了就是找不到
    if (isPreviewGrantId(id)) {
      const grant = ws.previews?.find(each => each.id === id);
      const parent = grant?.root.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
      return { tab, name: stem, ext, icon: grant ? <FileIcon fallback={iconOfFile(rel)} file={{ name: rel.slice(rel.lastIndexOf('/') + 1), parent }} /> : <Icon name="fileMissing" />, path: grant?.file ?? '', dirs: parent ? [parent] : [], missing: !grant };
    }
    const folder = ws.folders[id];
    return { tab, name: stem, ext, icon: <FileIcon fallback={iconOfFile(rel.slice(rel.lastIndexOf('/') + 1))} file={{ name: rel.slice(rel.lastIndexOf('/') + 1), parent: parentName(rel) }} />, path: pathOf(ws, id, rel), dirs: [...rel.split('/').slice(0, -1).reverse(), ...(folder ? [folder.name] : [])], missing: !folder?.there };
  }
  const report = ws.reports[slug];
  // 找不到的文档（TB7）：服务器说了它上次的样子时照它（名字、上级目录、路径，为什么），图标是缺失的那一个。文件夹找不到了（盘没接上）的，列表里还有它
  const fact = !report || ws.folders[report.workspace ?? '']?.there === false ? files[slug] : undefined;
  if (fact?.missing && (fact.name || fact.path)) {
    const named = fact.name || (fact.path ?? '').split('/').pop() || '';
    const [stem, ext] = fact.format === 'gallery-html' ? [splitName(named)[0], ''] : splitName(named);
    const folder = fact.folder ? ws.folders[fact.folder] : undefined;
    const dirs = [...(fact.path ?? '').split('/').slice(0, -1).reverse(), ...(folder && !folder.loose ? [folder.name] : [])];
    return { tab, name: stem || tab.title, ext, icon: <Icon name="fileMissing" />, path: pathOf(ws, fact.folder ?? undefined, fact.path ?? undefined), dirs, missing: true, gone: goneSaid(fact.why) };
  }
  if (!report) return missing(t('未命名文档'), <Icon name="page" />);
  const format = report.format ?? '';
  // 名字和侧栏那一行一样（SidebarFolder.tsx FolderDocRow）：旧版 Gallery 文档是文件夹名，Gallery 文档是不带 .html 的文件名，别的是文件名、扩展名另放
  const name = report.name ?? report.title;
  const [stem, ext] = format === 'gallery-legacy' ? [name, ''] : format === 'gallery-html' ? [splitName(name)[0], ''] : splitName(name);
  const value = live !== undefined ? live : report.icon ?? null;
  const file = fileOfEntry(slug);
  // 图片图标（只有页面上报的会是：列表里不带它）：和侧栏那一行一样取（Gallery 文档的在它旁边，Markdown 的在文件夹的状态目录）
  const picture = value?.startsWith('assets/') && report.workspace && file
    ? (format === 'gallery-html' ? `${projectBase(report.workspace)}${folderPictureUrl(file, value)}` : `${projectBase(report.workspace)}/__gallery/folder/icon?value=${encodeURIComponent(value)}`)
    : null;
  const icon = picture ? <img className="page-icon" src={picture} alt="" draggable={false} /> : <FileIcon icon={value ?? undefined} fallback={FORMAT_ICONS[format] ?? 'page'} file={{ name, parent: parentName(report.rel) }} />;
  const folder = report.workspace ? ws.folders[report.workspace] : undefined;
  const dirs = [...(report.rel ?? '').split('/').slice(0, -1).reverse(), ...(folder && !folder.loose ? [folder.name] : [])];
  return { tab, name: stem || reportTitle(report), ext, icon, path: pathOf(ws, report.workspace, report.rel), dirs, missing: false };
}

/**
 * 标签右键的「复制路径」（docs/workbench.md「Document tabs」）：图标、文字、提示、复制到的东西，都是侧栏里同一个文件那一行的「复制路径」那一个
 * （同一个命令、同样的参数：自定义页的 page.html，文件夹里文档、文件的完整路径，旧版 Gallery 文档的文件夹，单独打开、单独查看的文件自己）。
 * 没有路径的标签（扩展的页面）没有这一项；侧栏里没有它那一行的也没有（文件不在原处了：在回收站里、文件夹移除了或找不到、还没读到）。
 * 单独打开、单独查看的文件，文件找不到了它的行还在、还有这一项，标签照旧
 */
function copyPathEntry({ kind, slug }: TabTarget, ws: WorkspaceState): MenuEntry | null {
  const item = (tip: string, copy: () => void): MenuEntry => ({ icon: 'fileCode', label: t('复制路径'), tip, onSelect: copy });
  if (kind === 'page') return pageOf(slug, ws) ? item(t('这一页在电脑上的位置，可以直接告诉 Agent'), () => copyPagePath(slug)) : null;
  if (kind === 'extension') return null;
  const { id, rel } = fileParts(slug);
  if (isPreviewGrantId(id)) {
    const file = ws.previews?.find(grant => grant.id === id)?.file;
    return file ? item(file, () => copyLoosePath(file)) : null;
  }
  const folder = ws.folders[id];
  if (folder?.loose) {
    const { file } = folder.loose;
    return item(file, () => copyLoosePath(file));
  }
  if (!folder?.there) return null;
  if (kind === 'file') return item(t('这个文件在电脑上的位置，可以直接告诉 Agent'), () => copyFolderPath(id, rel));
  const report = ws.reports[slug];
  if (!report) return null;
  const tip = report.format === 'gallery-legacy' ? t('这个文件夹在电脑上的位置') : t('这份文档在电脑上的位置，可以直接告诉 Agent');
  return item(tip, () => copyFolderPath(id, report.rel ?? ''));
}

/** 重名的（名字和扩展名都一样）各配上它们的上级目录：从最近的一级起，够分开为止 */
function hintsOf(shown: Shown[]) {
  const hints = shown.map(() => '');
  const groups = new Map<string, number[]>();
  shown.forEach((one, at) => {
    const key = `${one.name}${one.ext}`;
    groups.set(key, [...(groups.get(key) ?? []), at]);
  });
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const deepest = Math.max(...group.map(at => shown[at].dirs.length));
    for (let depth = 1; depth <= deepest; depth += 1) {
      const labels = group.map(at => shown[at].dirs.slice(0, depth).reverse().join('/'));
      if (new Set(labels).size === labels.length || depth === deepest) {
        group.forEach((at, index) => { hints[at] = labels[index]; });
        break;
      }
    }
  }
  return hints;
}

/** 一个标签的点：活动的照会话状态，别的照它离开时的回执，再是别人改过、还没看的 */
function dotOf(shown: Shown, active: boolean, status: TabStatus | null | undefined, unseen: boolean): Dot | null {
  if (active) {
    if (!status || status.kind === 'calm') return null;
    return { tone: status.kind === 'busy' ? 'busy' : status.tone === 'danger' ? 'danger' : 'warn', label: status.text };
  }
  if (shown.tab.left === 'stored') return { tone: 'warn', label: t('修改还没写进文件，留在这台电脑上，打开时写回') };
  if (shown.tab.left === 'held') return { tone: 'danger', label: t('有冲突待处理') };
  if (shown.tab.left === 'unstored') return { tone: 'danger', label: t('有修改没存下') };
  return unseen ? { tone: 'new', label: t('刚在外部修改过') } : null;
}

/** 标签条放不下时两头的渐隐宽（tab-bar.css 的 --tb-tabs-fade 的最大值，和 sheets.css 的一样 18）：把活动的标签滚进来时让开它 */
const FADE = 18;

/**
 * 标签条：status 是活动标签的保存状态（Topbar.tsx），onCurrent 是点活动的那个时做的（回到页面顶上），
 * editing 换掉活动标签的名字（自定义页在 ··· › 重命名 时，标题就地能改）
 */
export function TabBar({ pane, status, onCurrent, editing }: { pane?: PaneId; status?: TabStatus | null; onCurrent?: () => void; editing?: ReactNode }) {
  const all = useStore(tabsStore);
  // 每栏一条标签条（两栏并排）：只列这一栏自己的标签，选中的是这一栏显示着的那个（焦点栏的是活动标签，另一栏的是 other.tab）
  const own = useOwnTabs(pane);
  const shownOther = useStore(splitStore, state => (pane && state.other?.pane === pane ? state.other.tab : null));
  const tabs = own ? all.tabs.filter(tab => own.includes(tab.id)) : all.tabs;
  const active = own && shownOther ? shownOther : all.active;
  const ws = useStore(workspaceStore);
  const unseen = useStore(updatesStore);
  const files = useStore(tabFilesStore);
  // 正在关的（等页面交出修改、等读者回答：state/tabGuard.ts）：画淡，× 不再接
  const closing = useStore(closingStore);
  // 正在移到另一个窗口的（等它交出修改、等新窗口接管：state/windowHandoff.ts）：和正在关的一样画淡
  const moving = useStore(movingStore);
  // 折叠成一栏时：藏着的另一栏显示的标签（.aside）和那一栏在左边还是右边；没分屏、每栏一条标签条时都是 null
  const asideTab = useStore(splitStore, state => state.other?.tab ?? null);
  const asideSide = useStore(splitStore, state => (state.other ? (state.left === state.other.pane ? 'left' : 'right') : null));
  const activeTab = tabs.find(tab => tab.id === active) ?? null;
  const activeDoc = activeTab?.target.kind === 'document' ? activeTab.target.slug : null;
  const liveIcon = useSessionIcon(activeDoc, useBarSessionStore());
  const shown = tabs.map(tab => describe(tab, ws, tab.id === active ? liveIcon : undefined, files));
  const hints = hintsOf(shown);
  const strip = useRef<HTMLDivElement>(null);
  // 放不下了没有（.over：两头出渐隐、拖标签时不裁边的那条规则看它）
  const [over, setOver] = useState(false);
  // 键盘走到的那一个（箭头键在标签之间走，Enter 换过去）；平时是活动的
  const [focused, setFocused] = useState<string | null>(null);
  const focus = focused && tabs.some(tab => tab.id === focused) ? focused : active;

  // 记下每个标签的名字（state/tabs.ts nameTab：以后恢复、文件找不到时显示）
  const names = shown.map(one => (one.missing ? '' : `${one.name}${one.ext}`)).join('\n');
  useEffect(() => {
    for (const one of shown) if (!one.missing) docTabs.nameTab(tabKey(one.tab.target), `${one.name}${one.ext}`);
  }, [names]);

  // 放不下了没有：标签加起来比标签条宽
  const measure = () => {
    const el = strip.current;
    if (el) setOver(el.scrollWidth > el.clientWidth + 1);
  };
  // 活动的那个滚进看得见的地方，也在两头的渐隐（FADE）之外（窄到只放得下它时按剩下的一半留；滚到头那一边没有渐隐，滚到头为止）
  const reveal = () => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>('.doc-tab.active');
    if (!el || !tab) return;
    const pad = Math.max(0, Math.min(FADE, (el.clientWidth - tab.offsetWidth) / 2));
    if (tab.offsetLeft < el.scrollLeft + pad) el.scrollLeft = Math.max(0, tab.offsetLeft - pad);
    else if (tab.offsetLeft + tab.offsetWidth > el.scrollLeft + el.clientWidth - pad) el.scrollLeft = tab.offsetLeft + tab.offsetWidth - el.clientWidth + pad;
  };
  // 每次画完量一次（标签、名字变了）；换了标签、开了新的、放不下了或又放得下了时把活动的滚进来（读者自己横着滚开的，别的时候不拉回去）
  useLayoutEffect(measure);
  useLayoutEffect(reveal, [active, tabs.length, over]);
  // 标签条变宽变窄（窗口、侧栏）：再量，宽度真变了时也把活动的滚进来
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      measure();
      if (el.clientWidth !== width) {
        width = el.clientWidth;
        reveal();
      }
    });
    watch.observe(el);
    if (el.parentElement) watch.observe(el.parentElement);
    return () => watch.disconnect();
  }, []);

  // 滚轮：竖着滚的换成横着滚（放不下时）
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 按住一个标签左右拖动排顺序（lib/rowDrag.ts）：按在 ×、改名框、正在改名的那一个上不拖
  useRowDrag(strip, {
    items: row => [...row.querySelectorAll<HTMLElement>(':scope > .doc-tab')],
    pick: (target, row) => {
      if (target.closest('input, .row-rename, .doc-tab-close')) return null;
      const tab = target.closest<HTMLElement>('.doc-tab');
      return tab && tab.parentElement === row && !tab.classList.contains('editing') ? tab : null;
    },
    keyOf: el => el.dataset.tab ?? '',
    drop: (id, before) => { moveTab(id, before); },
    // 在窗口外松开：移到另一个窗口（桌面版外壳在松开的那一点开一个主窗口，浏览器版是浏览器的新标签页）
    out: (id, at) => { if (desktopWindow()) toNewWindow(id, { x: at.screenX, y: at.screenY }); else void moveToWindow(id, { open: openBrowserTab() }); },
    // 看得出要往外拖了：外壳先备着那个窗口（0.5.4），松开就在那里
    leaning: (id, on) => { if (on) void readyNewWindow(id); else unreadyNewWindow(); },
  });

  const go = (tab: Tab) => {
    if (tab.id === active) onCurrent?.();
    else void switchTab(tab.id);
  };
  // 窗口里只有这一个标签、两栏并排（同一个文件的两种视图，每栏各显示它）：closeTab 不关最后一个标签，× 关的是这一栏（退出分屏，另一栏占满），
  // 和只剩一个标签时 Ctrl/⌘+W 一样（desktop.ts）
  const close = (tab: Tab) => void (own && pane && all.tabs.length < 2 ? closeSide(pane) : closeTab(tab.id));
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex(tab => tab.id === focus);
    if (at < 0 || (e.target as Element).closest('input, .row-rename')) return;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const to = step ? (at + step + tabs.length) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
    if (to >= 0) {
      e.preventDefault();
      setFocused(tabs[to].id);
      strip.current?.querySelector<HTMLElement>(`[data-tab="${tabs[to].id}"]`)?.focus();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(tabs[at]); }
    else if (e.key === 'Delete') { e.preventDefault(); close(tabs[at]); }
  };

  const titleOf = (one: Shown) => `${one.name}${one.ext}`;

  // 右键一个标签（分屏 SV5）：Gallery 的菜单卡片。在右侧打开只给没显示在哪一栏的；交换两侧、关闭这一侧只给显示在某一栏的；取消分屏分屏时都给
  const menuOf = (tab: Tab): MenuEntry[] => {
    const split = splitStore.get();
    const pane = paneOfTab(split, tab.id, tabsStore.get().active);
    const side: MenuEntry[] = [];
    if (pane === null) side.push({ icon: 'splitRight', label: toSide() === 'left' ? t('在左侧打开') : t('在右侧打开'), onSelect: () => void openToSide(tab.target) });
    // 焦点栏的标签：它的另一种视图开到旁边（SV6，./sideFaces.ts：在右侧打开源码、原文、文档视图、表格）
    if (pane !== null && tab.id === tabsStore.get().active) side.push(...sideFaceEntries(tab.target));
    if (pane !== null && split.other) side.push({ icon: 'swap', label: t('交换两侧'), onSelect: () => { swapSides(); } }, { icon: 'close', label: t('关闭这一侧'), onSelect: () => void closeSide(pane) });
    if (split.other) side.push({ icon: 'splitOff', label: t('取消分屏'), onSelect: () => void unsplit() });
    // 到别处去的一组，和上面隔一条线：桌面版的「在新窗口中打开」，紧跟着「复制路径」，两项之间没有线（用户 2026-12-22）。
    // 在新窗口中打开（0.5.2）和拖出窗口一样，标签移到外壳新开的一个主窗口（moveToWindow）。浏览器版没有这一项：原来是「在新标签页打开」（浏览器的新标签页），
    // 可网页版的“新标签页”已经是这个窗口的标签（Ctrl/⌘+点、中键、双击），同一个词在这里指浏览器的，对不上；用户 2026-12-17 第 54 条：
    // 彻底删掉网页版菜单里的「在新标签页打开」（2026-12-17 的视觉检查）；拖出窗口时浏览器拦了新标签页，提示条上有「在新标签页打开」
    const path = copyPathEntry(tab.target, ws);
    const away: MenuEntry[] = [
      ...(desktopWindow() ? [{ icon: 'external' as const, label: t('在新窗口中打开'), onSelect: () => toNewWindow(tab.id) }] : []),
      ...(path ? [path] : []),
    ];
    return [
      ...side,
      ...(side.length ? [{ kind: 'sep' as const }] : []),
      { icon: 'close', label: t('关闭标签页'), onSelect: () => close(tab) },
      { icon: 'stackMinus', label: t('关闭其他标签页'), disabled: tabs.length < 2, onSelect: () => void closeOtherTabs(tab.id) },
      ...(away.length ? [{ kind: 'sep' as const }, ...away] : []),
    ];
  };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>, tab: Tab) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    const ownerKey = `tab-menu:${tab.id}`;
    openMenu(e.currentTarget, menuOf(tab), { ownerKey, point: { x: e.clientX, y: e.clientY } });
    if (desktopWindow()) readyWhileOpen(tab.id, ownerKey);
  };

  return (
    <div className={cls('tb-tabs', over && 'over')} data-pane={pane}>
      <div ref={strip} className="doc-tabs" role="tablist" aria-label={t('标签页')} onKeyDown={onKeyDown}>
        {shown.map((one, at) => {
          const { tab } = one;
          const on = tab.id === active;
          // 另一栏显示着的（焦点栏显示着的算 .active）：淡淡的底常显，提示里说在哪一侧
          const aside = !own && !on && tab.id === asideTab;
          const dot = dotOf(one, on, status, Boolean(unseen[tabKey(tab.target)]));
          const title = titleOf(one);
          // 提示：名字，点的意思或找不到的为什么，在分屏的哪一侧
          const placed = aside ? (asideSide === 'left' ? t('显示在左侧') : t('显示在右侧')) : null;
          const said = [dot?.label ?? one.gone, placed].filter(Boolean).join(' · ') || undefined;
          return (
            <div
              key={tab.id}
              className={cls('doc-tab', on && 'active', aside && 'aside', one.missing && 'missing', Boolean(editing) && on && 'editing', (closing.has(tab.id) || moving === tab.id) && 'closing')}
              role="tab"
              aria-selected={on}
              aria-busy={closing.has(tab.id) || moving === tab.id || undefined}
              aria-label={said ? `${title}（${said}）` : title}
              tabIndex={tab.id === focus ? 0 : -1}
              data-tab={tab.id}
              data-key={tabKey(tab.target)}
              data-tip={said ? `${title} · ${said}` : title}
              data-sub={one.path || undefined}
              data-tip-delay={600}
              onFocus={() => setFocused(tab.id)}
              onMouseDown={e => { if (e.button === 1) e.preventDefault(); }} // 中键：挡住 Windows 的自动滚动，抬起时（auxclick）关掉
              onAuxClick={e => { if (e.button === 1) { e.preventDefault(); close(tab); } }}
              onClick={() => go(tab)}
              onContextMenu={e => onContextMenu(e, tab)}
            >
              <span className="pg-icon">{one.icon}</span>
              {editing && on ? editing : (
                <span className="doc-tab-name">{one.name}{one.ext && <span className="doc-tab-ext">{one.ext}</span>}</span>
              )}
              {hints[at] && !(editing && on) && <span className="doc-tab-hint">{hints[at]}</span>}
              {dot && <span className={cls('doc-tab-dot', dot.tone)} role="img" aria-label={dot.label} />}
              <button
                type="button"
                className="doc-tab-close"
                tabIndex={-1}
                aria-label={t('关闭标签页')}
                onClick={e => { e.stopPropagation(); close(tab); }}
              >
                <Icon name="close" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

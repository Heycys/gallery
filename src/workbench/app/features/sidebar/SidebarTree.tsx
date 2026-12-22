import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { currentEntry, navStore } from '../../state/navigation';
import { updatesStore } from '../../state/updates';
import { FAV, TEMP, allFilesOf, sectionCollapsed, setAllFiles, toggleSection, treeStore, type SectionKey } from '../../state/tree';
import { collapseFolderColumn, copyFolderPath, expandFolderColumn, folderColumnHasFolders, folderColumnOpen, removeFolderColumn, renameExtension, renameFolderColumn, revealFolderPath } from '../../workspace/commands';
import { openFolderSettings } from './FolderSettings';
import { columnPath, columnShown, columnTitle, workspaceStore } from '../../workspace/store';
import type { Column } from '../../workspace/types';
import { localFolderEntry, openFolderForm, unifiedNoFolders } from './FolderForm';
import { FolderRows } from './SidebarFolder';
import { LooseFiles, tempRows, tempSectionEntries } from './SidebarLoose';
import { folderNewEntries, openNewMenu } from './newMenu';
import { ExtensionRows, extensionColumnMenuEntries } from './SidebarExtension';
import { RenameInput, startRename, useRenaming } from './RenameInput';
import { useTreeDnd } from './useTreeDnd';
import { useTreeFileDrop } from './useTreeFileDrop';
import { CollectionsArea } from './SidebarCollections';
import { OldColumnTag, OldLine, OldNote, oldPlaces, showsNote, type OldColumn } from '../migration/MigrationSidebar';
import { migrationStore } from '../../state/migration';
import { FavoriteFileRow, favoriteFileShown, useFavoriteFiles } from './SidebarFavorites';
import { favoritesStore } from '../../state/favorites';
import { FOLDER_ENTRY, isFolderEntry } from '../../../../shared/project-id.mjs';
import { revealRow } from '../../state/treeModel';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 侧栏滚动区：「收藏」，合集，然后是并列的几栏（shared/outline-shape.mjs）：添加的文件夹各一栏（SidebarFolder.tsx，docs/folders.md：
 * 条目是文件夹里真实的文件，位置可以拖），扩展提供的栏（SidebarExtension.tsx：位置可以拖，条目归扩展管），登记过的旧版工作区那一栏原地换成
 * 迁移的一节（OldSection）。新建在头部；回收区和写作偏好在底部的「设置」里；侧栏空白处的右键是 Gallery 的菜单（Sidebar.tsx 的 .sb-inner 上，blankMenu.tsx：添加文件夹…、导入为 Gallery 文档…、
 * 新建合集、全部折叠或全部展开，用户 2026-12-17）
 */
export function SidebarTree({ onScrolled }: { onScrolled: (scrolled: boolean) => void }) {
  const ws = useStore(workspaceStore);
  const tree = useStore(treeStore);
  const nav = useStore(navStore);
  const unseen = useStore(updatesStore);
  // 迁移卡片（4a-2）：旧版工作区那一栏换成小卡片、栏头的标记（features/migration/MigrationSidebar.tsx）
  const mig = useStore(migrationStore, s => s.side);
  const current = currentEntry(nav);
  const { revealNonce } = nav;
  const scrollRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  useTreeDnd(scrollRef, lineRef);
  // 从系统（资源管理器、访达）拖进来的文件、文件夹：复制进落在的那个文件夹（tree-drop，useTreeFileDrop.ts）
  useTreeFileDrop(scrollRef);
  // 滚动条占的宽（--sb-bar：浏览器画滚动条时 8px，覆盖式的滚动条没有就是 0）：栏右边的空让出这一块，页面项右边离侧栏边和左边一样（sidebar.css .section；用户 2026-12-13）
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    const measure = () => box.style.setProperty('--sb-bar', `${box.offsetWidth - box.clientWidth}px`);
    measure();
    const watch = new ResizeObserver(measure); // 内容区的宽跟着滚动条出现、消失变，所以盯着它就够了
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  useFavoriteFiles();
  const favoriteFiles = useStore(favoritesStore, s => s.files);
  // 「临时文件」（0.5.2）：最近打开的那几个，一个也没有、或整栏藏起来了时这一节不出现
  const temp = ws.foldersOn && !ws.recent?.hidden ? tempRows(ws) : [];

  // 打开文档时把它滚动到可见位置。本地文件夹一栏里的一篇按这一栏的行模型找（state/treeModel.ts revealRow）：导航刚展开了它上面的几层
  // （revealNonce 变了：从搜索、地址、链接打开，新建的文件）时等它那一层读到再滚，至多 6 秒，换了文档就不等了；只是换了打开着的（点了侧栏的一行）只看现在的。
  // 扩展的栏、「临时文件」里的行不在模型里，照旧在页面上找
  const revealedAt = useRef(revealNonce);
  useEffect(() => {
    const revealed = revealedAt.current !== revealNonce;
    revealedAt.current = revealNonce;
    const item = folderItemOf(current);
    if (item) {
      let stopped = false;
      void revealRow(item.column, { key: `doc:${item.doc}` }, { wait: revealed ? REVEAL_WAIT : 0, stop: () => stopped });
      return () => { stopped = true; };
    }
    scrollRef.current?.querySelector(`.row[data-id="${CSS.escape(current ?? '')}"]:is([data-scope="ext"], [data-scope="folder"])`)?.scrollIntoView({ block: 'nearest' });
  }, [current, revealNonce]);

  // 收藏：文件夹里的文档（3f，SidebarFavorites.tsx：缺失的也列出来）。别的键（旧版工作区的 slug、链接）静默不列，这台浏览器存着的那份不动
  const favs = ws.meta.favorites.filter(s => isFolderEntry(s) && favoriteFileShown(s, ws, favoriteFiles));
  // 旧版的内容（5a-B）：我的文档还是旧版的布局时排在最前面的一节；登记过的旧版工作区在它那一栏原来的位置（大纲里它的栏：{ id, workspace }，
  // 4a-2 的设计稿，5a-G 恢复），各一节（只有小卡片或一行字）；大纲里没有它的栏的（服务没答，或刚登记）排在我的文档后面、各栏前面
  const old = oldPlaces(ws, mig);
  const placedOld = new Set(ws.meta.groups.flatMap(column => (column.workspace ? [column.workspace] : [])));

  return (
    <div className="sb-scroll" ref={scrollRef} onScroll={e => onScrolled(e.currentTarget.scrollTop > 0)}>
      {ws.status === 'loading' && <div className="sb-note wait">{t('正在读取文档…')}</div>}
      {ws.status === 'offline' && <div className="sb-note">{t('没有连上本地服务')}</div>}
      {ws.status === 'ready' && (
        <>
          {favs.length > 0 && (
            <Section sectionKey={FAV} label={t('收藏@section')} collapsed={!!tree.collapsedSections[FAV]} updated={favs.some(s => s !== current && Boolean(unseen[s]))}>
              {favs.map(s => <FavoriteFileRow key={s} entry={s} ws={ws} current={current} />)}
            </Section>
          )}
          {/* 合集（3b，SidebarCollections.tsx）：在收藏和各栏之间，还没有合集时不出现 */}
          <CollectionsArea current={current} />
          {old.mine && <OldSection old={old.mine} collapsed={!!tree.collapsedSections[oldKey(old.mine)]} />}
          {old.others.filter(each => !each.ws || !placedOld.has(each.ws)).map(each => <OldSection key={oldKey(each)} old={each} collapsed={!!tree.collapsedSections[oldKey(each)]} />)}
          {ws.meta.groups.map(column => {
            // 旧版工作区的栏：原地换成它那一节（我的文档那一处在最上面，不在这里）
            if (column.workspace) {
              const each = old.others.find(other => other.ws === column.workspace);
              return each ? <OldSection key={column.id} old={each} collapsed={!!tree.collapsedSections[oldKey(each)]} /> : null;
            }
            if (!columnShown(column, ws)) return null;
            // 文件夹的栏（docs/folders.md）：按磁盘上的文件夹列出，条目不在目录里（SidebarFolder.tsx）
            if (column.folder) {
              return (
                <Section key={column.id} sectionKey={column.id} column={column} label={columnTitle(column, ws)} path={columnPath(column, ws)} collapsed={!!tree.collapsedSections[column.id]} updated={Object.keys(unseen).some(key => key.startsWith(`~${column.folder}/`) && key !== current)}>
                  <FolderRows id={column.folder} info={ws.folders[column.folder]} current={current} label={columnTitle(column, ws)} />
                </Section>
              );
            }
            if (column.extension) {
              return (
                <Section key={column.id} sectionKey={column.id} column={column} label={columnTitle(column)} path={columnPath(column, ws)} collapsed={!!tree.collapsedSections[column.id]}>
                  <ExtensionRows extension={ws.extensions.find(extension => extension.id === column.extension)} expanded={tree.expanded} current={current} />
                </Section>
              );
            }
            // 别的栏（服务器留着的「文档」栏、0.5.0 之前读者建的栏）不列
            return null;
          })}
          {/* 一栏也没有时（默认文件夹移除了，阶段 3c）：一句话和「添加文件夹…」 */}
          {unifiedNoFolders(ws) && (
            <div className="sb-note sb-no-folders">
              <span>{t('还没有文件夹')}</span>
              <button type="button" className="sb-add-folder" onClick={e => openFolderForm(e.currentTarget, null, 'sidebar-add-folder')}>{t('添加文件夹…')}</button>
            </div>
          )}
          {/* 临时文件（0.5.2，排查记录 3.3；0.5.2 以前叫「单独打开的文件」）：用户打开过的、不在任何添加的文件夹里的文档（2b，SidebarFolder.tsx LooseRows）和
              单独查看的图片、PDF、音视频（预览授权，媒体查看 P7，SidebarPreviews.tsx），最近打开的在前、最多上限个（SidebarLoose.tsx，loose-fold）。
              在各栏的后面、侧栏底部，默认收着只显示标题；标题的右键是隐藏临时文件、设置上限数量 */}
          {temp.length > 0 && (
            <Section sectionKey={TEMP} label={t('临时文件')} collapsed={sectionCollapsed(tree, TEMP)} menu={tempSectionEntries}
              updated={temp.some(row => !row.grant && Object.keys(unseen).some(key => key.startsWith(`~${row.key}/`) && key !== current))}>
              <LooseFiles current={current} />
            </Section>
          )}
        </>
      )}
      <div className="drop-line" ref={lineRef} />
    </div>
  );
}

/** 打开着的这一篇等它那一行画出来最多多久（导航刚展开了它上面的几层时） */
const REVEAL_WAIT = 6000;

/** 打开着的是侧栏里一栏（添加的文件夹，不是「临时文件」里单独打开的）里的一篇文档：那一栏的文件夹 id 和它的文件 id；别的 null */
function folderItemOf(current: string | null) {
  const match = current ? FOLDER_ENTRY.exec(current) : null;
  if (!match) return null;
  const ws = workspaceStore.get();
  const column = match[1];
  if (ws.folders[column]?.loose || !ws.meta.groups.some(group => group.folder === column)) return null;
  return { column, doc: match[2] };
}

/** 栏标题的右键和「···」共用菜单。侧栏按文件夹的监听事件自动更新。 */
function folderColumnMenuEntries(column: Column, anchorFor: () => HTMLElement, ownerKey: string): MenuEntry[] {
  const ws = workspaceStore.get();
  const id = column.folder!;
  const there = ws.folders[id]?.there !== false;
  // 只有文件时不显示折叠项。「全部文件」模式避免一次展开 node_modules 等大目录，只允许全部折叠。
  const all = allFilesOf(treeStore.get(), id);
  const fold: MenuEntry | null = all
    ? (folderColumnOpen(id) ? { icon: 'collapseAll', label: t('全部折叠'), onSelect: () => collapseFolderColumn(id) } : null)
    : folderColumnHasFolders(id) ? {
      kind: 'flip', key: 'fold', value: () => folderColumnOpen(id),
      on: { icon: 'collapseAll', label: t('全部折叠') }, off: { icon: 'expandAll', label: t('全部展开') },
      onChange: (open: boolean) => (open ? expandFolderColumn(id) : collapseFolderColumn(id)),
    } : null;
  // 最后两组照用户 2026-12-21 的顺序：「添加文件夹…」「显示全部文件」，分隔线，「文件夹设置…」「移除文件夹」（和「移到回收区」一样的红色）。
  // 前面几组的项和次序不动。一组空了（沙盒里没有添加文件夹、找不到文件夹时没有显示全部文件）不留多余的分隔线
  const groups: MenuEntry[][] = [
    [{ icon: 'rename', label: t('重命名'), tip: t('只改侧栏里这一栏的名字，文件夹本身不改名'), onSelect: () => startRename(column.id, 'column') }],
    [
      { icon: 'folderClosed', label: t('复制本地路径'), tip: ws.folders[id]?.root, onSelect: () => copyFolderPath(id, '', t('已复制本地路径')) },
      ...(there ? [{ icon: 'folder' as const, label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(id, '') }] : []),
    ],
    fold ? [fold] : [],
    [
      // 新建和导入不在这里：栏标题上的 ＋ 弹出的菜单里（newMenu.tsx folderNewEntries，MF-17）
      ...localFolderEntry(anchorFor, column.id, ownerKey),
      // 这一栏列什么（A4）：开着是「全部文件」，关着是「文档」（默认）
      ...(there ? [{ kind: 'switch' as const, key: 'all-files', icon: 'folderClosed' as const, label: t('显示全部文件'), tip: t('按磁盘上的样子列出全部文件夹和文件，带扩展名，包括 .github、.claude 这样的文件夹'), value: () => allFilesOf(treeStore.get(), id), onChange: (on: boolean) => setAllFiles(id, on) }] : []),
    ],
    [
      { icon: 'settings', label: t('文件夹设置…'), tip: t('附件位置、排除的路径、远程图片、允许联网'), onSelect: () => openFolderSettings(anchorFor(), id, ownerKey) },
      { icon: 'minus', label: t('移除文件夹'), tip: t('只是不在侧栏里显示，文件夹里的文件都不动；再添加回来，历史版本和图标都还在'), danger: true, onSelect: () => void removeFolderColumn(id) },
    ],
  ];
  return groups.filter(group => group.length).flatMap((group, at) => (at ? [{ kind: 'sep' as const }, ...group] : group));
}

/** 旧版内容那一节的键（折叠状态记在 state/tree.ts，和栏的一样）：按它的路径 */
const oldKey = (old: OldColumn) => `old:${old.root}`;

/**
 * 旧版内容的一节（5a-B，features/migration/MigrationSidebar.tsx）：栏头是名字（「我的文档」，或旧版工作区的名字）和「旧版」这类标记，
 * 光标停在名字上约 1 秒提示它的路径；里面是小卡片（OldNote），点过「稍后」或已经有了迁移时是一行字（OldLine）。没有 ＋、···，不能拖，不列出文档
 */
function OldSection({ old, collapsed }: { old: OldColumn; collapsed: boolean }) {
  return (
    <Section sectionKey={oldKey(old)} label={old.name} path={old.root} collapsed={collapsed}
      tag={<OldColumnTag old={old} />} className={cls('mig-old', old.mine && 'mig-mine')} status={old.status ?? (showsNote(old) ? 'note' : 'old')} root={old.root}>
      {showsNote(old) ? <OldNote old={old} /> : <OldLine old={old} />}
    </Section>
  );
}

/**
 * 分组（收藏，或一栏）。标题整行只占位置（拖放的落点、拖放线的宽度按整行量），悬停灰底只包着名字和三角（.sec-toggle），点它折叠 / 展开。
 * 文件夹的栏标题悬停时右边先是 ＋（在文件夹的根目录新建），再是 ···（这一栏的菜单），和下面条目的两个按钮一样的顺序；扩展的栏只有 ···；
 * 右键也是它的菜单，开在鼠标处；拖动标题调整栏的顺序（useTreeDnd）。文件夹或扩展栏的名字上停约 1 秒提示文件夹或 sidebar.json 的路径（data-tip，data-tip-delay）。
 * 收藏、旧版内容那一节没有菜单；「临时文件」只有右键的菜单（menu：隐藏临时文件、设置上限数量，没有 ＋ ···）。名字在一个盒子里（.sec-text），放不下时样式从末尾用 … 收住。
 * 给样式的钩子：.sec-label（名字）、.sec-toggle[data-tip]（路径）。收着时里面有别人刚改了、还没看的页面（updated），标题右端有蓝点（state/updates.ts）
 */
function Section({ sectionKey, column, label, path = null, collapsed, updated = false, tag, className, status, root, menu: own, children }: {
  sectionKey: SectionKey; column?: Column; label: string; path?: string | null; collapsed: boolean; updated?: boolean;
  /** 不是栏的一节自己的右键菜单（「临时文件」的）：没有 ＋ ··· 按钮，只在标题上右键 */
  menu?: () => MenuEntry[];
  /** 栏头名字右边的标记（旧版工作区的「旧版」「迁移中」……，4a-2）、整栏多一个 class 和 data-mig-status，旧版内容那一节的路径（data-old-root） */
  tag?: ReactNode; className?: string; status?: string; root?: string;
  children: ReactNode;
}) {
  const ownerKey = `sec:${sectionKey}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const renaming = useRenaming(sectionKey, 'column');
  const headRef = useRef<HTMLDivElement>(null);
  const anchorFor = (fallback: HTMLElement) => () => (headRef.current?.isConnected ? headRef.current : fallback);
  const extension = Boolean(column?.extension);
  const folder = Boolean(column?.folder);
  // 菜单：扩展的栏、文件夹的栏才有，「临时文件」只有右键的（收藏、旧版内容那一节没有）
  const menu = extension || folder || Boolean(own);
  const entries = (fallback: HTMLElement): MenuEntry[] => (column?.extension ? extensionColumnMenuEntries(column) : column?.folder ? folderColumnMenuEntries(column, anchorFor(fallback), ownerKey) : own ? own() : []);
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename') || !menu) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(e.currentTarget), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const onMore = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    openMenu(e.currentTarget, entries(e.currentTarget), { placement: 'bottom-start', ownerKey });
  };
  return (
    <div className={cls('section', !collapsed && 'expanded', className)} data-section={sectionKey} data-column={column?.id} data-extension={column?.extension} data-folder={column?.folder} data-mig-status={status} data-old-root={root}>
      <div ref={headRef} className={cls('sec-head', menuOpen && 'menu-open', renaming && 'renaming')} data-section={sectionKey} data-column={column?.id} data-extension={column?.extension} data-folder={column?.folder} onContextMenu={onContextMenu}>
        {renaming && column ? (
          // 改名框在名字平时的位置上：.sec-toggle、.sec-text 两层盒子，改名框是 .sec-text 里的一段行内的字，和 .sec-label 一样（sidebar.css），
          // 字落在同一个物理像素上。点在字后面的灰底上是把光标放到末尾，不是失焦保存
          <span className="sec-toggle" onMouseDown={e => {
            const field = e.currentTarget.querySelector<HTMLElement>('.row-rename');
            if (!field || field.contains(e.target as Node)) return;
            e.preventDefault();
            field.focus({ preventScroll: true });
            const range = document.createRange();
            range.selectNodeContents(field);
            range.collapse(false);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
          }}>
            <span className="sec-text">
              <RenameInput title={label} label={t('栏的名字')} onSave={(value, baseTitle) => { if (column.extension) void renameExtension(column.extension, value, baseTitle); else if (column.folder) renameFolderColumn(column.folder, value); }} />
            </span>
          </span>
        ) : (
          <button className="sec-toggle" aria-expanded={!collapsed} onClick={() => toggleSection(sectionKey)} data-tip={path ?? undefined} data-tip-delay={path ? 1000 : undefined}>
            <span className="sec-text">
              <span className="sec-label">{label}</span>
            </span>
            <span className="sec-chev"><Icon name="chevron" /></span>
          </button>
        )}
        {!renaming && tag}
        {/* 收着的栏里有别人刚改了、还没看的页面：标题右端的蓝点（.row-new，悬停时让给 ＋ ···） */}
        {collapsed && updated && !renaming && <span className="row-new" role="img" aria-label={folder ? t('里面有文档刚在外部修改过') : t('里面有页面刚被 Agent 更新')} />}
        {menu && column && !renaming && (
          <div className="sec-actions">
            {/* 文件夹的栏：＋ 弹「新建」菜单，建在文件夹的根目录（docs/folders.md「New documents」） */}
            {folder && column.folder && <FolderPlus id={column.folder} ownerKey={ownerKey} menuOpen={menuOpen} />}
            <button className="row-act" data-tip={t('这一栏的操作…')} aria-label={t('这一栏的操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
          </div>
        )}
      </div>
      {!collapsed && <div className="tree">{children}</div>}
    </div>
  );
}

/** 本地文件夹那一栏标题上的 ＋：弹「新建」菜单，建在根目录（newMenu.tsx，MF-17：每次选种类，第一项是 Gallery 文档） */
function FolderPlus({ id, ownerKey, menuOpen }: { id: string; ownerKey: string; menuOpen: boolean }) {
  return <button className="row-act" data-tip={t('在这个文件夹里新建文档')} aria-label={t('在这个文件夹里新建文档')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={e => { e.stopPropagation(); openNewMenu(e.currentTarget, folderNewEntries(id, ''), { ownerKey, placement: 'bottom-start' }); }}><Icon name="plus" /></button>;
}

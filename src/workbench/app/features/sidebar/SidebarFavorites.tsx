import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { rowGroup } from './rowGroup';
import { FileIcon, Icon, parentName } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import * as api from '../../workspace/api';
import { favoriteFilesSoon, favoritesStore, loadFavoriteFiles, showFavoriteMissing } from '../../state/favorites';
import { openOwnTab, openReport } from '../../state/navigation';
import { clickIntent, middleOpens, ownTabOnDoubleClick } from '../../state/tabOpen';
import type { OpenIntent } from '../../state/tabs';
import { updatesStore } from '../../state/updates';
import { useSessionIcon } from '../report/useSessionTitle';
import { changeIcon, renameFolderEntry, toggleFavorite } from '../../workspace/commands';
import { spotLabel } from '../../workspace/collections';
import { workspaceStore, type WorkspaceState } from '../../workspace/store';
import type { Report } from '../../workspace/types';
import { FORMAT_ICONS, folderRowMenu, splitName } from './SidebarFolder';
import { RenameInput, renameOnF2, secondClick, startRename, useRenaming } from './RenameInput';
import { openIconPicker, useIconPicking } from './iconPicker';
import { DatabaseRows, leaveFull, useDatabaseRows } from './SidebarDatabases';
import { fileOfEntry, isFolderEntry } from '../../../../shared/project-id.mjs';
import { projectBase } from '../../../../shared/workspace-address.mjs';
import { folderPictureUrl } from '../../../../shared/media.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 收藏里本地文件夹的文档（3f，docs/folders.md「Favorites」，docs/workbench.md「Favorites」）：和 Gallery 文档的收藏排在一起（同一份收藏、同样拖动排序），
 * 一篇一行，样子和文件夹里那一行一样：行首是它的图标（设了图标的是它，没设是格式的图标），名字是文件名（Gallery 文档不带 .html，别的扩展名淡一点）。
 * 行上没有来源（用户 9.7：来源只在悬停提示、右键菜单和打开后顶部的路径里，侧栏优先保证标题完整、干净）：悬停提示是「来自 增长项目 › 周报」和文件名，
 * 菜单的底部也写着。点它在右边打开，双击开成它自己的标签，F2 和菜单里的「重命名」改名（真的改文件名，和文件夹里那一行同一个操作），点行首的图标换图标。菜单是文件夹里那一行的菜单
 * （第一项是取消收藏）。文件不在添加的文件夹里了（删了、进了回收站、文件夹从侧栏移除了、找不到文件夹）：和合集里缺失的引用一样画（虚线的一页、灰的名字、
 * 右边淡黄的「缺失」），点它在文档区说明原来在哪、给候选（FavoriteMissing），菜单是「找回…」和「取消收藏」；文件回来了（还原、文件夹加回、改名后接回）自己恢复。
 * 钩子：.row.fav-file[data-scope="fav"][data-depth="0"][data-id=条目][data-kind="folder"]，缺失的另有 .fav-missing（useTreeDnd.ts 认它们）
 */

/** 收藏里的这一条是不是本地文件夹的文档、现在能不能画出来（本地文件夹开着；服务器说过它，或文件夹里已经读到过它） */
export const favoriteFileShown = (entry: string, ws: WorkspaceState, files = favoritesStore.get().files) => isFolderEntry(entry) && ws.foldersOn && !ws.sandbox && Boolean(files[entry] ?? ws.reports[entry]);

/** 侧栏一打开就读一次收藏里文件夹文档的情况，之后收藏、文件夹里的文件变了再读（和合集一样） */
export function useFavoriteFiles() {
  useEffect(() => {
    void loadFavoriteFiles();
    const unheard = [api.onWorkspaceChange(favoriteFilesSoon), api.onFolderChange(favoriteFilesSoon)];
    return () => unheard.forEach(stop => stop());
  }, []);
}

/** 来源：文件夹的名字（侧栏里的）接上里面各层，「增长项目 › 周报」 */
function sourceOf(folder: string | null, path: string | null) {
  const name = (folder && workspaceStore.get().folders[folder]?.name) || '';
  const dir = path?.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  return name ? spotLabel(name, dir) : dir.split('/').join(' › ');
}

/** 一篇的样子：服务器说的（GET favorites）和文件夹里读到的（reports）合起来，读到的优先（刚改的名字、图标） */
function viewOf(entry: string, report: Report | undefined) {
  const fact = favoritesStore.get().files[entry];
  const missing = Boolean(fact?.missing);
  const name = (missing ? fact?.name : report?.name ?? fact?.name) || '';
  return {
    missing, why: fact?.why, name,
    folder: (missing ? fact?.folder : report?.workspace ?? fact?.folder) ?? null,
    path: (missing ? fact?.path : report?.rel ?? fact?.path) ?? null,
    format: (missing ? fact?.format : report?.format ?? fact?.format) ?? null,
    file: fact?.file ?? fileOfEntry(entry) ?? '',
    icon: report?.icon ?? fact?.icon ?? null,
  };
}

export function FavoriteFileRow({ entry, ws, current }: { entry: string; ws: WorkspaceState; current: string | null }) {
  useStore(favoritesStore, s => s.files[entry]);
  const shownMissing = useStore(favoritesStore, s => s.missing === entry);
  const report = ws.reports[entry];
  const view = viewOf(entry, report);
  const { missing, folder, path, name, format, file } = view;
  const rowRef = useRef<HTMLDivElement>(null);
  const ownerKey = `row:fav:${entry}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const picking = useIconPicking(ownerKey);
  const renaming = useRenaming(entry, 'fav');
  const liveIcon = useSessionIcon(entry);
  const updated = useStore(updatesStore, unseen => Boolean(unseen[entry])) && entry !== current;
  const gallery = format === 'gallery-html';
  const [stem, extension] = gallery ? [splitName(name)[0], ''] : splitName(name);
  const title = stem || t('找不到的文档');
  const source = sourceOf(folder, path);
  const icon = liveIcon !== undefined ? liveIcon : view.icon;

  // 打开着的这一篇里的多维表格列在这一行下面（SidebarDatabases.tsx）；其中一个整页开着时，当前项是它那一行，点这一行是退出整页
  const databases = useDatabaseRows(missing ? null : entry);
  // intent（TB3）：Ctrl、⌘+点击和中键是这个窗口的新标签（桌面版、浏览器版一样：state/tabOpen.ts），和文件夹里那一行一样
  const open = (intent: OpenIntent = 'replace') => {
    if (renaming) return;
    if (missing || !folder) { showFavoriteMissing(entry); return; }
    showFavoriteMissing(null);
    if (intent !== 'replace' || !leaveFull(entry)) void openReport(entry, { reveal: false, intent });
  };
  const foot: MenuEntry = { kind: 'foot', content: <span className="menu-foot-line"><Icon name="folder" /><span>{source || t('不在添加的文件夹里')}<br />{name || title}</span></span> };
  const entries = (): MenuEntry[] => {
    if (missing || !folder || !path) return [
      { icon: 'fileMissing', label: t('找回…'), tip: t('看看它可能在哪里'), onSelect: open },
      { kind: 'sep' },
      { icon: 'starOff', label: t('取消收藏'), tip: t('只从收藏里拿掉'), onSelect: () => toggleFavorite(entry) },
      foot,
    ];
    return [...folderRowMenu(folder, { doc: file }, { path, name, renameKey: entry, renameScope: 'fav' }), foot];
  };
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!missing && renameOnF2(e, () => startRename(entry, 'fav'))) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  };
  // 更换图标（点行首的图标，和文件夹里那一行一样：表情或图标，存在 Gallery 的数据目录，不写进文件）；缺失的点图标就是点这一行
  const onChangeIcon = () => {
    if (missing || !folder) { open(); return; }
    const anchor = rowRef.current?.querySelector<HTMLElement>('.row-icon') ?? rowRef.current;
    if (!anchor) return;
    void openIconPicker({ anchor, owner: ownerKey, value: icon, pictures: false, onPick: value => void changeIcon({ kind: 'document', slug: entry }, value) });
  };
  const pictureSrc = (value: string) => (gallery ? `${projectBase(folder!)}${folderPictureUrl(file, value)}` : `${projectBase(folder!)}/__gallery/folder/icon?value=${encodeURIComponent(value)}`);
  const selected = missing ? shownMissing : entry === current && !shownMissing && databases.full === null;
  const why = view.why === 'trashed' ? t('在回收站里') : view.why === 'folder' ? t('所在的文件夹已从侧栏移除') : view.why === 'away' ? t('所在的文件夹现在找不到') : t('文件不在原处了');
  return (
    <div className="node">
      <div
        ref={rowRef}
        className={cls('row fav-file', missing && 'fav-missing', selected && 'selected', (picking || menuOpen) && 'menu-open', picking && 'picking', renaming && 'renaming', updated && 'updated')}
        {...rowGroup(title + extension)}
        aria-current={selected ? 'page' : undefined}
        style={{ '--depth': 0 } as CSSProperties}
        data-id={entry}
        data-scope="fav"
        data-depth={0}
        data-kind="folder"
        data-format={format ?? undefined}
        onClick={e => { if (!secondClick(e)) open(clickIntent(e)); }}
        {...middleOpens(how => { if (!missing) open(how); })}
        onDoubleClick={e => { if (!renaming && !missing) ownTabOnDoubleClick(e, () => void openOwnTab({ kind: 'document', slug: entry })); }}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
      >
        <button className="row-icon" tabIndex={-1} aria-label={missing ? t('打开') : t('更换图标')} data-tip={missing ? undefined : t('更换图标')} onClick={e => { e.stopPropagation(); onChangeIcon(); }}>
          <span className="pg-icon">{missing
            ? <Icon name="fileMissing" />
            : icon?.startsWith('assets/') ? <img className="page-icon" src={pictureSrc(icon)} alt="" draggable={false} /> : <FileIcon icon={icon ?? undefined} fallback={FORMAT_ICONS[format ?? ''] ?? 'page'} file={{ name: name || title, parent: parentName(path) }} />}</span>
        </button>
        {renaming
          ? <RenameInput title={name} label={t('文件名')} selection={[0, stem.length]} onSave={value => void renameFolderEntry(folder!, { doc: file }, value, name).then(() => loadFavoriteFiles())} />
          : <div className="row-title" data-tip={missing ? (source ? t('{0}；上次在 {1}', why, source) : why) : source ? t('来自 {0}', source) : undefined} data-sub={name || undefined} data-tip-delay={600}>{title}{extension && <span className="row-ext">{extension}</span>}</div>}
        {missing && !renaming && <span className="row-tag row-missing"><span>{t('缺失')}</span></span>}
        {updated && !renaming && !missing && <span className="row-new" role="img" aria-label={t('刚在外部修改过')} />}
        {!renaming && (
          <div className="row-actions">
            <button className="row-act" data-tip={missing ? t('找回、取消收藏') : t('改名、取消收藏等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
          </div>
        )}
      </div>
      <DatabaseRows entry={entry} rows={databases} depth={1} />
    </div>
  );
}

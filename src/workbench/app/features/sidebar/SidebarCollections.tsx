import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { rowGroup } from './rowGroup';
import { FileIcon, Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import * as api from '../../workspace/api';
import { COLLECTIONS_SECTION, collectionKey, collectionsSoon, collectionsStore, findCollection, loadCollections, nodeOfItem, rowsOf, type CollectionNode } from '../../state/collections';
import { openOwnTab, openReport } from '../../state/navigation';
import { clickIntent, middleOpens, ownTabOnDoubleClick } from '../../state/tabOpen';
import type { OpenIntent } from '../../state/tabs';
import { openElsewhereEntries } from './openMenus';
import { setExpandedKey, toggleExpandedKey, toggleSection, treeStore } from '../../state/tree';
import { useSessionIcon } from '../report/useSessionTitle';
import { copyFolderPath, renameFolderEntry, revealFolderPath } from '../../workspace/commands';
import {
  cancelRename, collectionTitle, createInCollection, deleteAllCollections, deleteCollection, itemName, newCollection, newSubCollection, removeFromCollection, renameCollection,
  setCollectionHome, spotLabel, spotsFor, type Place, type Spot,
} from '../../workspace/collections';
import { workspaceStore } from '../../workspace/store';
import type { CollectionItem } from '../../workspace/types';
import { addToCollectionEntry, NestedMenu } from './collectionMenus';
import { FORMAT_ICONS, splitName } from './SidebarFolder';
import { RenameInput, renameOnF2, secondClick, startRename, useRenaming } from './RenameInput';
import { DatabaseRows, leaveFull, useDatabaseRows } from './SidebarDatabases';
import { projectBase } from '../../../../shared/workspace-address.mjs';
import { folderPictureUrl } from '../../../../shared/media.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 侧栏的合集区（3b，照用户确认的合集设计稿第二版：B 的结构、A 的克制；docs/folders.md「Collections」，src/server/collections.mjs）：
 * 在收藏和各栏之间，还没有合集时整个不出现（第一个合集从侧栏空白处的右键「新建合集」或文件夹里一篇文档的「添加到合集 › 新建合集…」建出来，用户 2026-12-17），
 * 有了以后在标题的右键菜单里新建（标题右边不放 ＋：用户 2026-12-13 更正「合集栏目的右侧需要删除那个+号新建合集按钮」）；标题的右键菜单最后是「删除合集」
 * （只有一个合集时）或「删除所有合集」（两个以上），只删合集、文件都不动，不确认，底部提示带撤销；删光了这一区就不出现了（用户 2026-12-17）。
 * 一个合集一行（一摞的图标、名字，收着时右边是它引用了几个文件），里面是文档的引用（图标、文件名，和文件夹里那一行一样；下面可以挂别的项）、
 * 子合集（和合集那一行一样，2026-12-13 起代替分组：用户「合集本来就是可以变成子合集的」）、缺失的引用（虚线的一页、灰的名字、右边淡黄的「缺失」）。
 * 空着的合集下面不写提示（用户 2026-12-13：不用出现「把文件夹里的文档拖到这里」）。行上没有来源：来源在悬停提示（「来自 增长项目 › 周报」和文件名）、
 * 右键菜单的底部、打开后顶部的真实路径里。合集里只动引用：菜单里没有删除文件，只有「移出合集」；改名是真的改文件名（和文件夹里那一行一样）。
 * 钩子：.section[data-section="collections"]、.row[data-scope="coll"][data-coll][data-item][data-kind="coll" | "doc"]（useTreeDnd.ts 认它们）：
 * 合集那一行 data-coll 是它自己的 id，子合集的还有 data-parent（它所在的合集）、data-item（它自己的 id）；文档那一行 data-coll 是它所在的合集
 */
export function CollectionsArea({ current }: { current: string | null }) {
  const on = useStore(collectionsStore, s => s.on);
  const list = useStore(collectionsStore, s => s.list);
  const shown = useStore(workspaceStore, s => s.foldersOn && !s.sandbox);
  const collapsed = useStore(treeStore, s => Boolean(s.collapsedSections[COLLECTIONS_SECTION]));
  const expanded = useStore(treeStore, s => s.expanded);
  const menuOpen = usePopoverOwner('sec:collections');
  // 第一次画出来时读一次；工作区（workbench.json 写了：合集改了）、本地文件夹（文件改名、删除、移动）变了再读
  useEffect(() => {
    void loadCollections();
    const unheard = [api.onWorkspaceChange(collectionsSoon), api.onFolderChange(collectionsSoon)];
    return () => unheard.forEach(stop => stop());
  }, []);
  if (!on || !shown || !list.length) return null;
  const make = () => void newCollection().then(id => { if (id) startRename(id, 'coll'); });
  // 两组（2026-12-17 的视觉检查：原来三组各一项）：新建合集、全部折叠 ⇄ 全部展开 / 删除合集（或删除所有合集），底部一行灰字。
  // 全部折叠 ⇄ 全部展开和侧栏空白处的那一项一样（blankMenu.tsx，Menu.tsx 的 flip）：有合集展开着（expanded 里 coll: 开头的键）就是「全部折叠」，
  // 都收着时是「全部展开」（每个合集、子合集、挂着别的项的引用都展开）；点了菜单不关，这一行原地换成另一项
  const anyOpen = () => Object.keys(treeStore.get().expanded).some(key => key.startsWith('coll:'));
  const entries = (): MenuEntry[] => [
    { icon: 'plus', label: t('新建合集'), onSelect: make },
    {
      kind: 'flip', key: 'fold', value: anyOpen,
      on: { icon: 'collapseAll', label: t('全部折叠') }, off: { icon: 'expandAll', label: t('全部展开') },
      onChange: open => (open ? expandAllCollections() : collapseAllCollections()),
    },
    { kind: 'sep' },
    // 一个合集时「删除合集」（就是它，删除这个合集那一项做的事），两个以上「删除所有合集」（一起删、一句提示一次撤销）；不是红字，和合集那一行的「删除这个合集」一样：只删合集。
    // 底部的灰字跟着单复数（视觉检查 2026-12-17）
    ...(list.length === 1
      ? [{ icon: 'trash' as const, label: t('删除合集'), onSelect: () => void deleteCollection(list[0].id) },
        { kind: 'foot' as const, content: t('删除合集只删这份组织，文件都不动。') }]
      : [{ icon: 'trash' as const, label: t('删除所有合集'), onSelect: () => void deleteAllCollections() },
        { kind: 'foot' as const, content: t('只删这些合集，文件都不动。') }]),
  ];
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey: 'sec:collections', point: { x: e.clientX, y: e.clientY } });
  };
  return (
    <div className={cls('section', 'coll-section', !collapsed && 'expanded')} data-section={COLLECTIONS_SECTION}>
      <div className={cls('sec-head', menuOpen && 'menu-open')} data-section={COLLECTIONS_SECTION} onContextMenu={onContextMenu}>
        <button className="sec-toggle" aria-expanded={!collapsed} onClick={() => toggleSection(COLLECTIONS_SECTION)}>
          <span className="sec-text"><span className="sec-label">{t('合集')}</span></span>
          <span className="sec-chev"><Icon name="chevron" /></span>
        </button>
      </div>
      {!collapsed && (
        <div className="tree">
          {list.map(collection => <CollectionRow key={collection.id} collection={collection} parent={null} depth={0} expanded={expanded} current={current} />)}
        </div>
      )}
    </div>
  );
}

/** 合集都收起（合集区标题的「全部折叠」、侧栏空白处的「全部折叠」）：expanded 里 coll: 开头的都拿掉 */
export function collapseAllCollections() {
  treeStore.set(s => ({ ...s, expanded: Object.fromEntries(Object.entries(s.expanded).filter(([key]) => !key.startsWith('coll:'))) as Record<string, true> }));
}

/** 合集都展开（合集区标题的「全部展开」、侧栏空白处的「全部展开」）：每个合集、里面的子合集、下面挂着别的项的引用 */
export function expandAllCollections() {
  for (const collection of collectionsStore.get().list) {
    setExpandedKey(collectionKey(collection.id), true);
    for (const { scope, item } of rowsOf(collection.id, collection.items)) {
      if (item.kind === 'coll') setExpandedKey(collectionKey(item.id), true);
      else if (item.children.length) setExpandedKey(collectionKey(scope, item.key), true);
    }
  }
}

/** 一处来源怎么说：文件夹的名字接上里面各层（「增长项目 › 周报」），文件夹不在侧栏里时用最后知道的 */
function sourceOf(item: Extract<CollectionItem, { kind: 'doc' }>) {
  const name = (item.folder && workspaceStore.get().folders[item.folder]?.name) || '';
  const dir = item.path?.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '';
  return name ? spotLabel(name, dir) : dir.split('/').join(' › ');
}

/**
 * 在合集里新建（合集那一行、里面一项的 ＋；设计稿第 13、14 张）：记住了默认新建位置、它还能用时直接在那里建；否则一张小的位置菜单：
 * 「在「X」里新建，文件放在」、能选的各处（workspace/collections.ts spotsFor）、「记住为这个合集的默认新建位置」（开关，菜单不关）；
 * 记住的位置不能用了（文件夹从侧栏移除了、找不到、里面那个文件夹没了）时顶上说明，不偷偷重建，「记住」仍然开着，选完就更新成新位置。
 * 侧栏知道的「还能用」可能已经过时（那个文件夹刚在外面改了名、删了，侧栏还没再读）：直接新建前先问一次服务器
 */
async function newInCollection(given: CollectionNode, anchor: HTMLElement, ownerKey: string, place: Place = {}) {
  let collection = given;
  if (collection.home?.ok) {
    await loadCollections();
    collection = findCollection(given.id)?.node ?? given;
  }
  const home = collection.home;
  if (home?.ok) {
    void createInCollection(collection.id, { folder: home.folder, dir: home.dir, name: home.name ?? '' }, { remember: true, place });
    return;
  }
  let remember = Boolean(home);
  const spots = spotsFor(collection);
  const gone = home && !home.ok ? spotLabel(home.name ?? t('那个文件夹'), home.dir) : null;
  const why = home?.why === 'folder' ? t('记住的位置「{0}」已从侧栏移除', gone ?? '') : home?.why === 'away' ? t('记住的位置「{0}」现在找不到', gone ?? '') : t('记住的位置「{0}」里的文件夹不在了', gone ?? '');
  const pick = (spot: Spot) => () => void createInCollection(collection.id, { folder: spot.folder, dir: spot.dir, name: spot.name }, { remember, place });
  const entries: MenuEntry[] = [
    gone
      ? { kind: 'note', content: <div className="coll-warn"><Icon name="warn" /><span>{why}<small>{t('Gallery 不会重建它，请重新选一个位置。')}</small></span></div> }
      : { kind: 'head', label: t('在「{0}」里新建，文件放在', collectionTitle(collection)) },
    ...(spots.length ? spots.map((spot): MenuEntry => ({ icon: 'folder', label: spot.label, onSelect: pick(spot) })) : [{ kind: 'empty' as const, label: t('先添加一个本地文件夹') }]),
    { kind: 'sep' },
    { kind: 'switch', icon: 'pin', label: t('记住为这个合集的默认新建位置'), tip: t('以后点 ＋ 直接在那里新建，不再问；在合集的菜单里能改'), value: () => remember, onChange: on => { remember = on; } },
  ];
  openMenu(anchor, entries, { placement: 'bottom-start', ownerKey, className: 'coll-spots' });
}

/** 合集菜单里「默认新建位置」的子菜单：能选的各处（选中的打勾）、「每次询问」（不记住） */
function homeEntries(collection: CollectionNode): MenuEntry[] {
  const home = collection.home;
  const spots = spotsFor(collection);
  return [
    { kind: 'head', label: t('在这个合集里新建的文件放在') },
    ...spots.map((spot): MenuEntry => ({ icon: 'folder', label: spot.label, check: Boolean(home?.ok && home.folder === spot.folder && home.dir === spot.dir), onSelect: () => void setCollectionHome(collection.id, { folder: spot.folder, dir: spot.dir, name: spot.name }) })),
    { kind: 'sep' },
    { icon: 'restore', label: t('每次询问'), check: !home, onSelect: () => void setCollectionHome(collection.id, null) },
  ];
}

/** 合集里的一项：子合集是合集那一行（CollectionRow），文档的引用是 ItemRow；scope 是它所在的合集 */
function itemRow(scope: CollectionNode, item: CollectionItem, depth: number, expanded: Record<string, true>, current: string | null) {
  return item.kind === 'coll'
    ? <CollectionRow key={item.key} collection={nodeOfItem(item)} parent={scope.id} depth={depth} expanded={expanded} current={current} />
    : <ItemRow key={item.key} collection={scope} item={item} depth={depth} expanded={expanded} current={current} />;
}

/**
 * 合集那一行（顶层的，和合集里的子合集，parent 是它所在的合集）：展开箭头、一摞的图标、名字，收着时右边是引用了几个文件（子合集里的也算）；
 * 悬停时 ＋（在合集里新建）和 ···（重命名、新建子合集、默认新建位置、删除这个合集）
 */
function CollectionRow({ collection, parent, depth, expanded, current }: { collection: CollectionNode; parent: string | null; depth: number; expanded: Record<string, true>; current: string | null }) {
  const key = collectionKey(collection.id);
  const open = Boolean(expanded[key]);
  const ownerKey = `row:coll:${collection.id}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const plusOpen = usePopoverOwner(`${ownerKey}:new`);
  const renaming = useRenaming(collection.id, 'coll');
  const title = collectionTitle(collection);
  const homeTip = collection.home?.ok ? spotLabel(collection.home.name ?? '', collection.home.dir) : null;
  const entries = (): MenuEntry[] => [
    { icon: 'rename', label: t('重命名'), onSelect: () => startRename(collection.id, 'coll') },
    { icon: 'stackPlus', label: t('新建子合集'), onSelect: () => void newSubCollection(collection.id).then(id => { if (id) startRename(id, 'coll'); }) },
    { icon: 'folder', label: t('默认新建位置'), kbd: homeTip ?? (collection.home ? t('不能用了') : t('每次询问')), submenu: () => <NestedMenu entries={homeEntries(collection)} /> },
    { kind: 'sep' },
    { icon: 'trash', label: t('删除这个合集'), onSelect: () => void deleteCollection(collection.id) },
    { kind: 'foot', content: t('删除合集只删这份组织，文件都不动。') },
  ];
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const toggle = () => toggleExpandedKey(key);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (renameOnF2(e, () => startRename(collection.id, 'coll'))) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setExpandedKey(key, e.key === 'ArrowRight'); }
  };
  return (
    <div className={cls('node', open && 'open')}>
      <div
        className={cls('row has-kids coll-row', (menuOpen || plusOpen) && 'menu-open', renaming && 'renaming')}
        {...rowGroup(title, 'toggle')}
        aria-expanded={open}
        style={{ '--depth': depth } as CSSProperties}
        data-id={key}
        data-scope="coll"
        data-coll={collection.id}
        data-item={parent ? collection.id : ''}
        data-parent={parent ?? undefined}
        data-kind="coll"
        data-depth={depth}
        onClick={e => { if (!renaming && !secondClick(e)) toggle(); }}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
      >
        <button className="row-chevron" tabIndex={-1} aria-expanded={open} aria-label={open ? t('折叠') : t('展开')} onClick={e => { e.stopPropagation(); toggle(); }}><Icon name="chevron" /></button>
        <div className="row-icon"><span className="pg-icon"><Icon name="stack" /></span></div>
        {renaming
          ? <RenameInput title={collection.title} label={t('合集的名字')} placeholder={t('未命名合集')} onSave={value => void renameCollection(collection.id, value)} onCancel={() => cancelRename(collection.id)} />
          : <div className="row-title" data-tip-cut="">{title}</div>}
        {!open && !renaming && collection.count > 0 && <span className="row-tag row-count">{collection.count}</span>}
        {!renaming && (
          <div className="row-actions">
            <button className="row-act" data-tip={t('在这个合集里新建')} aria-label={t('在这个合集里新建')} onClick={e => { e.stopPropagation(); setExpandedKey(key, true); void newInCollection(collection, e.currentTarget, `${ownerKey}:new`); }}><Icon name="plus" /></button>
            <button className="row-act" data-tip={t('改名、子合集、默认新建位置…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
          </div>
        )}
      </div>
      {open && (
        <div className="kids">
          {collection.items.map(item => itemRow(collection, item, depth + 1, expanded, current))}
        </div>
      )}
    </div>
  );
}

/**
 * 合集里一篇文档的引用：行首是它的图标（和文件夹里那一行一样：设了图标的是它，没设是格式的图标），名字是文件名（Gallery 文档不带 .html，
 * 别的扩展名淡一点）；点它在右边打开（顶部是它在磁盘上的真实路径），双击开成它自己的标签，F2 和菜单里的「重命名」改名（真的改文件名）；悬停提示是它的来源。缺失的：点它在文档区说明
 * 原来在哪、给候选（MissingView）。都能有子项（左边的展开箭头）。collection 是它所在的合集（顶层的或子合集）
 */
function ItemRow({ collection, item, depth, expanded, current }: { collection: CollectionNode; item: Extract<CollectionItem, { kind: 'doc' }>; depth: number; expanded: Record<string, true>; current: string | null }) {
  const key = collectionKey(collection.id, item.key);
  const renameKey = `${collection.id}/${item.key}`;
  const hasKids = item.children.length > 0;
  const open = hasKids && Boolean(expanded[key]);
  const ownerKey = `row:coll:${renameKey}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const plusOpen = usePopoverOwner(`${ownerKey}:new`);
  const renaming = useRenaming(renameKey, 'coll');
  const located = useStore(collectionsStore, s => s.located === renameKey);
  const shownMissing = useStore(collectionsStore, s => s.missing?.collection === collection.id && s.missing.key === item.key);
  const doc = item;
  const missing = Boolean(doc.missing);
  const liveIcon = useSessionIcon(doc.entry ?? '');
  // 打开着的这一篇里的多维表格列在这一行下面（SidebarDatabases.tsx）；其中一个整页开着时，当前项是它那一行，点这一行是退出整页
  const databases = useDatabaseRows(!doc.missing ? doc.entry : null);
  const knownIcon = useStore(workspaceStore, s => (doc.entry ? s.reports[doc.entry]?.icon : undefined));
  const rowRef = useRef<HTMLDivElement>(null);
  const toggle = () => { if (hasKids) toggleExpandedKey(key); };
  // intent（TB3）：Ctrl、⌘+点击和中键是这个窗口的新标签（桌面版、浏览器版一样：state/tabOpen.ts），和文件夹里那一行一样
  const openRow = (intent: OpenIntent = 'replace') => {
    if (missing || !item.entry) { collectionsStore.set(s => ({ ...s, missing: { collection: collection.id, key: item.key } })); return; }
    collectionsStore.set(s => (s.missing ? { ...s, missing: null } : s));
    if (intent !== 'replace' || !leaveFull(item.entry)) void openReport(item.entry, { reveal: false, intent });
  };
  const source = sourceOf(doc);
  const entries = (): MenuEntry[] => {
    const foot: MenuEntry = { kind: 'foot', content: <span className="menu-foot-line"><Icon name="folder" /><span>{source || t('不在添加的文件夹里')}<br />{item.name}</span></span> };
    const remove: MenuEntry = { icon: 'stackMinus', label: t('移出合集'), tip: t('只从「{0}」里拿掉，文件不受影响', collectionTitle(collection)), onSelect: () => void removeFromCollection(collection.id, item) };
    if (missing || !item.entry || !item.folder || !item.path) return [
      { icon: 'fileMissing', label: t('找回…'), tip: t('看看它可能在哪里'), onSelect: openRow },
      { kind: 'sep' },
      remove,
      foot,
    ];
    const folder = item.folder, path = item.path, entry = item.entry;
    // 分组照文件夹里文档那一行的（用户 2026-12-17，SidebarFolder.tsx folderRowMenu）：打开、重命名、添加到其他合集… / 复制路径、在文件夹中显示、在右侧打开
    // （桌面版再有在新窗口中打开，openMenus.ts；开新标签的那一项侧栏里都没有）/ 移出合集；在外部编辑器中打开同一天去掉了
    return [
      { icon: 'page', label: t('打开'), onSelect: () => void openReport(entry, { reveal: false }) },
      { icon: 'rename', label: t('重命名'), tip: t('改的是文件名，合集里的引用跟着它'), onSelect: () => startRename(renameKey, 'coll') },
      addToCollectionEntry(item.file, itemName(item), { except: collection.id, label: t('添加到其他合集…') }),
      { kind: 'sep' },
      { icon: 'fileCode', label: t('复制路径'), tip: t('这份文档在电脑上的位置，可以直接告诉 Agent'), onSelect: () => copyFolderPath(folder, path) },
      { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(folder, path) },
      ...openElsewhereEntries({ kind: 'document', slug: entry }),
      { kind: 'sep' },
      remove,
      foot,
    ];
  };
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (renameOnF2(e, startItemRename)) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRow(); }
    else if (hasKids && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); setExpandedKey(key, e.key === 'ArrowRight'); }
  };
  const startItemRename = () => { if (!missing) startRename(renameKey, 'coll'); };
  const selected = !missing ? (doc.entry === current && !collectionsStore.get().missing && databases.full === null) : shownMissing;

  let icon = null;
  let titleView = null;
  {
    const gallery = doc.format === 'gallery-html';
    const [stem, extension] = gallery ? [splitName(doc.name)[0], ''] : splitName(doc.name);
    const value = liveIcon !== undefined ? liveIcon : doc.icon ?? knownIcon ?? null;
    const pictureSrc = (picture: string) => (gallery ? `${projectBase(doc.folder!)}${folderPictureUrl(doc.file, picture)}` : `${projectBase(doc.folder!)}/__gallery/folder/icon?value=${encodeURIComponent(picture)}`);
    icon = missing
      ? <Icon name="fileMissing" />
      : value?.startsWith('assets/') ? <img className="page-icon" src={pictureSrc(value)} alt="" draggable={false} /> : <FileIcon icon={value ?? undefined} fallback={FORMAT_ICONS[doc.format ?? ''] ?? 'page'} file={{ name: doc.name }} />;
    titleView = renaming
      ? <RenameInput title={doc.name} label={t('文件名')} selection={[0, stem.length]} onSave={value => void renameFolderEntry(doc.folder!, { doc: doc.file }, value, doc.name).then(() => loadCollections())} />
      : <div className="row-title" data-tip={source ? t('来自 {0}', source) : undefined} data-sub={doc.name} data-tip-delay={600}>{stem}{extension && <span className="row-ext">{extension}</span>}</div>;
  }
  return (
    <div className={cls('node', open && 'open')}>
      <div
        ref={rowRef}
        className={cls('row coll-item', hasKids && 'has-kids', missing && 'coll-missing', selected && 'selected', (menuOpen || plusOpen) && 'menu-open', renaming && 'renaming', located && 'located')}
        {...rowGroup(doc.name)}
        aria-current={selected ? 'page' : undefined}
        aria-expanded={hasKids ? open : undefined}
        style={{ '--depth': depth } as CSSProperties}
        data-id={key}
        data-scope="coll"
        data-coll={collection.id}
        data-item={item.key}
        data-kind={item.kind}
        data-depth={depth}
        data-entry={doc.entry}
        data-format={doc.format ?? undefined}
        onClick={e => { if (!renaming && !secondClick(e)) openRow(clickIntent(e)); }}
        {...middleOpens(how => { if (!missing && !renaming) openRow(how); })}
        onDoubleClick={e => { if (!renaming && !missing && item.entry) ownTabOnDoubleClick(e, () => void openOwnTab({ kind: 'document', slug: item.entry! })); }}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
      >
        {hasKids && <button className="row-chevron" tabIndex={-1} aria-expanded={open} aria-label={open ? t('折叠') : t('展开')} onClick={e => { e.stopPropagation(); toggle(); }}><Icon name="chevron" /></button>}
        {icon && <div className="row-icon"><span className="pg-icon">{icon}</span></div>}
        {titleView}
        {missing && !renaming && <span className="row-tag row-missing"><span>{t('缺失')}</span></span>}
        {!renaming && (
          <div className="row-actions">
            {!missing && <button className="row-act" data-tip={t('在下面新建')} aria-label={t('在下面新建')} onClick={e => { e.stopPropagation(); setExpandedKey(key, true); void newInCollection(collection, e.currentTarget, `${ownerKey}:new`, { ref: item.key, pos: 'inside' }); }}><Icon name="plus" /></button>}
            <button className="row-act" data-tip={missing ? t('找回、移出合集') : t('改名、移出合集等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
          </div>
        )}
      </div>
      <DatabaseRows entry={doc.entry ?? ''} rows={databases} depth={depth + 1} />
      {open && (
        <div className="kids">
          {item.children.map(child => itemRow(collection, child, depth + 1, expanded, current))}
        </div>
      )}
    </div>
  );
}

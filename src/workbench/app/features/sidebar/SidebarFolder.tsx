import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { rowGroup } from './rowGroup';
import { Icon, PageIcon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { openOwnTab, openReport } from '../../state/navigation';
import { clickIntent, middleOpens, ownTabOnDoubleClick } from '../../state/tabOpen';
import type { OpenIntent } from '../../state/tabs';
import { openElsewhereEntries } from './openMenus';
import { updatesStore } from '../../state/updates';
import { followFolders, folderKey, foldersStore, loadLevel, trashingAt, trashingStore, warmBin, type LevelState } from '../../state/folders';
import { allFilesOf, setExpandedKey, toggleExpandedKey, treeStore } from '../../state/tree';
import { EntryLevelRows } from './SidebarAllFiles';
import { addLooseFolder, changeFolderIcon, changeIcon, chooseFolderRoot, copyFolderPath, copyLoosePath, copyMigrationAsk, duplicateFolderDoc, forgetLooseFile, renameFolderEntry, revealFolderPath, toggleFavorite, trashFolderEntry } from '../../workspace/commands';
import { RenameInput, renameOnF2, secondClick, startRename, useRenaming, type RenameScope } from './RenameInput';
import { useSessionIcon } from '../report/useSessionTitle';
import { openIconPicker, useIconPicking } from './iconPicker';
import type { FolderEntryDir, FolderEntryDoc, FolderInfo } from '../../workspace/types';
import { learnFolderDocs, workspaceStore } from '../../workspace/store';
import { bareFolderId } from '../../../../shared/project-id.mjs';
import { projectBase } from '../../../../shared/workspace-address.mjs';
import { folderPictureUrl } from '../../../../shared/media.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import { addToCollectionEntry, collectionsShown, referencedFoot } from './collectionMenus';
import { folderNewEntries, openNewMenu, pageNewEntries } from './newMenu';
import { isPageFormat } from '../../../../shared/subpages.mjs';
import { convertEntry } from './convertMenu';
import { DatabaseRows, leaveFull, useDatabaseRows } from './SidebarDatabases';
import { PickCell, usePick } from './usePick';
import { coveredIn, pickAll, pickingIn, pickRow, selectionStore, startPicking } from '../../state/selection';
import { moveToEntry, pickedMenu } from './batchMenus';

/**
 * 本地文件夹的一栏里的条目（docs/folders.md「The column」）：按磁盘上真实的文件夹排，文件夹在前、文档在后，各按名字排（2- 在 10- 前，服务器排好的）。
 * 只列 Gallery 认得的文档（Markdown，P5 起还有普通 .html、.htm：行首是代码文件的图标，点开在沙盒里照原样显示；P7 起还有 .csv、.tsv：表格的图标，.jsonl、.ndjson：花括号的图标，点开是只读的表格或记录列表）和装着它们的文件夹。文件夹按需展开：点它（或它前面的箭头）读它那一层（state/folders.ts），
 * 展开的记在这台浏览器上（state/tree.ts）。文档那一行：格式的图标，文件名，扩展名淡一点（同一个文件夹里常有同名的 .md 和 .html）；点它在右边打开
 * （src/server/folder-runtime.mjs）。设了图标的文档（Gallery 数据目录的 meta.json）行首是它的图标，没设是格式的图标；点行首的图标换（表情或图标，
 * 和 Gallery 文档的行一样，P2c）。文件夹那一行悬停时右边有 ＋（在那个文件夹里新建 未命名.md，P2c）和 ···，文档那一行有 ···（P4b）：
 * 两种行的 ··· 和右键是它的菜单（folderRowMenu，照 Gallery 文档那一行的菜单分组），重命名在那一行上原地改（文档的只选中扩展名前面的部分）；
 * 选中那一行按 F2 也是（RenameInput.tsx renameOnF2；用户 2026-12-17 第 56 条起双击不再改名：文档那一行双击开成它自己的标签，文件夹那一行双击照旧只展开或收起一次）。文件夹那一行行首的文件夹图标也能点开图标选择器
 * 换成表情或图标（用户 2026-12-06），存在 Gallery 数据目录的 meta.json（dirs，按相对路径），不写进文件夹。
 * 外部改了一篇打开过的文档、读者还没再打开它（state/updates.ts，键 ~fp-<文件夹 id>/<文件 id>）：那一行右端一个蓝点（.row-new，「刚在外部修改过」，P3b），
 * 收着的文件夹里有这样的文档时点在文件夹那一行上（侧栏知道它在哪一层的才算；悬停时让给 ＋）。
 * 拖动（阶段 P6，useTreeDnd.ts 认 data-scope="folder"，docs/folders.md「Dragging」）：只在这一栏里拖，别的栏的条目也拖不进来；同一个文件夹里上下拖只改显示顺序
 * （服务器排好的：存在 Gallery 的数据目录），拖到别的文件夹是真的移动文件（commands.ts moveFolderEntry）。钩子：.row.folder-dir[data-folder][data-path]、.row.folder-doc[data-id][data-path]、.row-ext（扩展名）
 * 子页面（S3，用户 2026-12-17 第 39 条；docs/workbench.md「Subpages in the column」）：一页（Gallery 文档、Markdown）和它旁边同名的文件夹是一行，
 * 页面那一行（服务器说 paired 的文件夹这里不画，FolderLevelRows；页面那一行的箭头、＋、展开见 FolderDocRow）；拖到页面中间成为它的子页面（useTreeDnd.ts）
 */
export function FolderRows({ id, info, expanded, current }: { id: string; info: FolderInfo | undefined; expanded: Record<string, true>; current: string | null }) {
  useEffect(() => { followFolders(); }, []);
  // 「全部文件」（A4，SidebarAllFiles.tsx）：磁盘上真实的文件夹和文件；默认是「文档」（下面这一层）
  const all = useStore(treeStore, s => allFilesOf(s, id));
  if (!info) return null;
  if (!info.there) return <div className="sb-note inset folder-note" data-tip={info.root}>{t('找不到这个文件夹：{0}', info.root)}</div>;
  // 根换成了另一个文件夹（服务器不读它）：一句话，两个选择（docs/folders.md「The registry and the state」）
  if (info.replaced) return (
    <div className="sb-note inset folder-note folder-replaced" data-tip={info.root}>
      {t('这个位置现在是另一个文件夹')}
      <div className="folder-replaced-acts">
        <button className="dialog-btn" data-tip={t('当作原来的文件夹，历史和图标接上')} onClick={() => void chooseFolderRoot(id, 'rejoin')}>{t('接回')}</button>
        <button className="dialog-btn" data-tip={t('当作新文件夹，原来的历史留着不接')} onClick={() => void chooseFolderRoot(id, 'readd')}>{t('重新添加')}</button>
      </div>
    </div>
  );
  return all ? <EntryLevelRows id={id} dir="" depth={0} expanded={expanded} current={current} /> : <FolderLevelRows id={id} dir="" depth={0} expanded={expanded} current={current} />;
}

/**
 * 文档那一行行首的格式图标（没有自己的图标时）：Markdown 一页带字；认出的 Gallery 文档（单个 .html，2a）和 Gallery 文档栏里的一样，空白的一页（page）；
 * 没认出的 .html 是网页（地球，2b；P5 起原来是代码文件的图标）；CSV、JSONL；纯文本（MF-1：.txt、.log 一个 T，JSON 角上一对花括号，YAML 两根滑杆）；
 * LaTeX 的源文件（.tex、.bib、.sty 等）一页纸中间一个 Σ；旧版 Gallery 文档（doc.html 加 doc.json 的文件夹，2b）一个装着一页纸的文件夹
 */
export const FORMAT_ICONS: Record<string, IconName> = { markdown: 'fileText', 'gallery-html': 'page', 'web-html': 'web', csv: 'fileTable', xlsx: 'sheets', jsonl: 'fileBraces', text: 'fileType', json: 'fileBracesCorner', yaml: 'fileSliders', latex: 'fileSigma', code: 'fileCode', 'gallery-legacy': 'folderDoc' };

/**
 * 文件夹里放附件的 assets/（ResourceResolver 上传默认放在文档旁边的 assets/，迁移带过来的附件也在那里）：侧栏不列（5a-B），
 * 里面的 .html、.md 不当作文档列出来；文件照旧在，链接、图片照旧能用
 */
const attachmentsDir = (folder: FolderEntryDir) => folder.name.toLowerCase() === 'assets';

function FolderLevelRows({ id, dir, depth, expanded, current }: { id: string; dir: string; depth: number; expanded: Record<string, true>; current: string | null }) {
  const level: LevelState | undefined = useStore(foldersStore, s => s.levels[id]?.[dir]);
  // 正在移到回收站的行（tree-place，state/folders.ts trashingStore）：点了就不画，没删成的回来
  const trashing = useStore(trashingStore, s => s);
  useEffect(() => { if (level === undefined) void loadLevel(id, dir); }, [id, dir, level]);
  if (level === undefined || level === 'loading') return depth === 0 ? <div className="sb-note inset wait">{t('正在读取文件夹…')}</div> : null;
  if ('error' in level) return <div className="sb-note inset folder-note" style={{ '--depth': depth } as CSSProperties}>{t('这个文件夹读不出来：{0}', level.error)}</div>;
  // 子页面（docs/folders.md「Subpages」，S3）：和一页配上的同名文件夹（服务器标了 paired）不单列一行，它的内容在那一页的箭头下面（FolderDocRow 的 kids）；
  // 它还在 level.folders 里（排顺序时发给 folder/order 的文件夹名整份带着它，它在 order.json 里的位置不被覆盖）
  const folders = level.folders.filter(folder => !attachmentsDir(folder) && !folder.paired && !trashingAt(trashing, id, folder.path));
  const documents = level.documents.filter(doc => !trashingAt(trashing, id, doc.path));
  // 文件夹第一遍还没读完（C1，pending）：列出登记表里已经有的，整栏最后一行淡灰的「还有文件待发现…」（只在第一层说一次，展开的子文件夹不再重复），不当成空的；读完后整栏重新读
  if (depth === 0 && !folders.length && !documents.length && !level.pending) return <div className="sb-note inset folder-note">{t('这里没有 Gallery 能打开的文件（Markdown、HTML、CSV、JSONL、文本）')}</div>;
  return (
    <>
      {folders.map(folder => <FolderDirRow key={folder.path} id={id} folder={folder} depth={depth} expanded={expanded} current={current} />)}
      {documents.map(doc => <FolderDocRow key={doc.id} id={id} doc={doc} depth={depth} current={current} expanded={expanded} pages={level.subpages !== false} />)}
      {level.pending && depth === 0 && <div className="sb-note inset wait folder-pending">{t('还有文件待发现…')}</div>}
    </>
  );
}

/**
 * 文档行的 ··· 和右键共用四组。多选入口放在第一组，三个子菜单放在第三组，回收区单列。
 * 顶栏星标管理收藏，收藏区自己的行保留取消收藏。文件夹、单独打开的文件和旧版文档保留各自的操作。
 * 新建（Gallery 文档、Markdown、新建其他…、新建文件夹）和导入为 Gallery 文档… 不在这里：MF-17 起它们在文件夹那一行和栏头的 ＋ 弹出的菜单里（newMenu.tsx）。
 * 没有头、没有更换图标（行首的图标自己就是按钮）。renameScope：重命名在哪一行上原地改（文件夹那一栏里的是 folder，收藏里的那一行是 fav：SidebarFavorites.tsx）
 */
export function folderRowMenu(id: string, target: { doc?: string; dir?: string; legacy?: boolean; loose?: FolderInfo; format?: string; large?: boolean; kids?: string }, { path, name, renameKey, renameScope = 'folder', pick = [] }: { path: string; name: string; renameKey: string; renameScope?: RenameScope; pick?: MenuEntry[] }): MenuEntry[] {
  const dir = target.dir;
  // 单独打开的文件（2b）：复制路径 / 添加所在的文件夹（它就成了那个文件夹里的一篇）/ 从侧边栏移除（文件不动）；不在这里改名、删除
  const loose = target.loose?.loose;
  if (loose) return [
    { icon: 'fileCode', label: t('复制路径'), tip: loose.file, onSelect: () => copyLoosePath(loose.file) },
    { kind: 'sep' },
    { icon: 'folderInput', label: t('添加所在的文件夹'), tip: target.loose!.root, onSelect: () => void addLooseFolder(target.loose!.root) },
    { icon: 'minus', label: t('从侧边栏移除'), tip: t('只是不在这里显示，文件不动；再用 gallery open 打开又会出现'), onSelect: () => void forgetLooseFile(id) },
  ];
  // 旧版 Gallery 文档（2b）：只能看，迁移交给 Agent（定稿 9.7）：复制给 Agent 的话 / 复制路径、在文件夹中显示；不改名、不移动、不删
  if (target.legacy) return [
    { icon: 'copy', label: t('复制给 Agent 的话'), tip: t('让 Agent 把它迁移成单个 .html，迁移后就能编辑'), onSelect: () => copyMigrationAsk(id, path) },
    { kind: 'sep' },
    { icon: 'fileCode', label: t('复制路径'), tip: t('这个文件夹在电脑上的位置'), onSelect: () => copyFolderPath(id, path) },
    { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(id, path) },
    ...(pick.length ? [{ kind: 'sep' as const }, ...pick] : []),
  ];
  const collected = target.doc && collectionsShown();
  const entry = target.doc ? `~${id}/${target.doc}` : null;
  // 这一篇是哪种（行给的，收藏里的那一行没给时按侧栏读到的）：Gallery 文档和 Markdown 能创建副本（5a-B）
  const format = entry !== null ? target.format ?? workspaceStore.get().reports[entry]?.format : undefined;
  const copyable = format === 'gallery-html' || format === 'markdown';
  // 大文件和没有转换目标的格式不显示转换子菜单。
  const convert = entry !== null && !(target.large ?? workspaceStore.get().reports[entry]?.large) ? convertEntry(id, target.doc!, format, name, t('转换为其他格式')) : null;
  warmBin(id);
  const rename: MenuEntry = { icon: 'rename', label: t('重命名'), tip: t('改的是文件名，别的文档里指向它的链接可以一并更新'), onSelect: () => startRename(renameKey, renameScope) };
  const copyPath: MenuEntry = { icon: 'fileCode', label: t('复制路径'), tip: dir !== undefined ? t('这个文件夹在电脑上的位置') : t('这份文档在电脑上的位置，可以直接告诉 Agent'), onSelect: () => copyFolderPath(id, path) };
  const reveal: MenuEntry = { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(id, path) };
  const trash: MenuEntry = { icon: 'trash', label: dir !== undefined ? t('移到回收站') : t('移到回收区'), tip: dir !== undefined ? t('移走整个文件夹，包含侧栏没列出的文件，可以撤销') : t('按回收区设置移走，可以撤销'), danger: true, onSelect: () => void trashFolderEntry(id, target, name, path) };
  if (dir !== undefined) return [
    rename, { kind: 'sep' },
    copyPath, reveal, { kind: 'sep' },
    ...pick, moveToEntry(id, 'dir', dir), { kind: 'sep' },
    trash,
  ];
  return [
    rename,
    ...(renameScope === 'fav' && entry ? [{ icon: 'starOff' as const, label: t('取消收藏'), onSelect: () => toggleFavorite(entry) }] : []),
    copyPath,
    ...pick,
    { kind: 'sep' },
    ...(copyable ? [{ icon: 'duplicate' as const, label: t('创建副本'), tip: t('在同一个文件夹里复制一份'), onSelect: () => void duplicateFolderDoc(id, target.doc!) }] : []),
    ...(entry !== null ? openElsewhereEntries({ kind: 'document', slug: entry }) : []),
    reveal,
    { kind: 'sep' },
    ...(collected ? [addToCollectionEntry(target.doc!, name)] : []),
    moveToEntry(id, 'doc', path, target.doc, target.kids),
    ...(convert ? [convert] : []),
    { kind: 'sep' },
    trash,
    ...(collected ? referencedFoot(`~${id}/${target.doc}`) : []),
  ];
}

/**
 * 多选（docs/workbench.md「Choosing several」）在文档菜单第一组、文件夹菜单第三组（本地文件夹那一栏的行才有：它们带 data-pick；收藏、合集、单独打开的文件的没有）：
 * 不在这一栏的多选里时是「选择多个」（进多选，选上这一行）；在里面、这一行没选上时是「选择」和「全选」（这一栏屏幕上有的都选上），选上了的、
 * 随选中的文件夹一起的只有「全选」（选中的行上的整批菜单是 batch-ui 的）。row：开菜单的那一行
 */
export function pickEntries(row: HTMLElement | null): MenuEntry[] {
  const pick = row?.dataset.pick;
  const column = row?.closest<HTMLElement>('.section[data-folder]')?.dataset.folder;
  if (!row || !pick || !column) return [];
  const state = selectionStore.get();
  if (!pickingIn(column, state)) return [{ icon: 'tTodo', label: t('选择多个'), tip: t('选几项一起移动或删除；Shift+点击连选，Esc 退出'), onSelect: () => startPicking(row) }];
  const all: MenuEntry = { icon: 'tTodo', label: t('全选'), tip: t('这一栏里看得见的都选上（收着的文件夹里的不算）'), onSelect: () => pickAll(row) };
  if (state.set.has(pick) || coveredIn(column, row.dataset.path ?? '', state)) return [all];
  return [{ icon: 'check', label: t('选择'), onSelect: () => pickRow(row) }, all];
}

function FolderDirRow({ id, folder, depth, expanded, current }: { id: string; folder: FolderEntryDir; depth: number; expanded: Record<string, true>; current: string | null }) {
  const key = folderKey(id, folder.path);
  const open = Boolean(expanded[key]);
  const ownerKey = `row:folder:${key}`;
  const rowRef = useRef<HTMLDivElement>(null);
  const picking = useIconPicking(ownerKey);
  const menuOpen = usePopoverOwner(ownerKey);
  const renaming = useRenaming(key, 'folder');
  // 多选（usePick.tsx）：这一行的 key 是 dir:<路径>
  const pick = usePick(id, `dir:${folder.path}`, folder.path);
  // 选中的行上是整批的菜单（batchMenus.tsx pickedMenu），别的照旧是这一行的
  const entries = () => pickedMenu(rowRef.current) ?? folderRowMenu(id, { dir: folder.path }, { path: folder.path, name: folder.name, renameKey: key, pick: pickEntries(rowRef.current) });
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  // 收着、里面有外部刚改了、读者还没看的文档（侧栏读到过它那一层的）
  const updated = useStore(updatesStore, unseen => !open && Object.keys(unseen).some(entry => entry !== current && entry.startsWith(`~${id}/`) && (workspaceStore.get().reports[entry]?.rel ?? '').startsWith(`${folder.path}/`)));
  const toggle = () => toggleExpandedKey(key);
  // 更换图标（点行首的文件夹图标，用户 2026-12-06：文件夹也支持设置图标；和文档那一行一样的选择器，只有表情和图标，没有上传）：
  // 存在 Gallery 的数据目录（meta.json 的 dirs，按它的相对路径），不写进文件夹；改名、移动、外部改名时跟着它走。点它不展开、不收起
  const onChangeIcon = () => {
    const anchor = rowRef.current?.querySelector<HTMLElement>('.row-icon') ?? rowRef.current;
    if (!anchor) return;
    void openIconPicker({ anchor, owner: ownerKey, value: folder.icon ?? null, pictures: false, onPick: value => void changeFolderIcon(id, folder.path, value) });
  };
  // 键盘（焦点在这一行本身上时）：回车、空格展开或收起，→ ← 展开、收起（和文档的行一样），F2 改名
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!renaming && pick.key(e)) return;
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!pick.picking && renameOnF2(e, () => startRename(key, 'folder'))) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setExpandedKey(key, e.key === 'ArrowRight'); }
  };
  const iconInside = <span className="pg-icon"><PageIcon icon={folder.icon} fallback="folderClosed" /></span>;
  return (
    <div className={cls('node', open && 'open')}>
      <div
        ref={rowRef}
        className={cls('row has-kids folder-dir', (picking || menuOpen) && 'menu-open', picking && 'picking', renaming && 'renaming', pick.className)}
        {...rowGroup(folder.name, 'toggle')}
        {...pick.attrs}
        aria-expanded={open}
        style={{ '--depth': depth } as CSSProperties}
        data-id={key}
        data-scope="folder"
        data-depth={depth}
        data-folder={id}
        data-path={folder.path}
        onClick={e => { if (renaming || pick.click(e)) return; if (!secondClick(e)) toggle(); }}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
      >
        <button className="row-chevron" tabIndex={-1} aria-expanded={open} aria-label={open ? t('折叠') : t('展开')} onClick={e => { e.stopPropagation(); toggle(); }}>
          <Icon name="chevron" />
        </button>
        {pick.picking
          ? <PickCell picked={pick.picked} covered={pick.covered}>{iconInside}</PickCell>
          : <button className="row-icon" tabIndex={-1} aria-label={t('更换图标')} data-tip={t('更换图标')} onClick={e => { e.stopPropagation(); onChangeIcon(); }}>{iconInside}</button>}
        {renaming
          ? <RenameInput title={folder.name} label={t('文件夹的名字')} onSave={value => void renameFolderEntry(id, { dir: folder.path }, value, folder.name)} />
          : <div className="row-title" data-tip-cut="">{folder.name}</div>}
        {/* 收着时右边是里面（各层）有几篇文档，和合集收着时的数字一个样子（用户 2026-12-13：普通文件夹收起后，右侧也显示一个数字）；服务读这一层时算好（folder/tree 的 count） */}
        {!open && !renaming && (folder.count ?? 0) > 0 && <span className="row-tag row-count">{folder.count}</span>}
        {updated && !renaming && <span className="row-new" role="img" aria-label={t('里面有文档刚在外部修改过')} />}
        {/* ＋：弹「新建」菜单（Gallery 文档第一项、Markdown、新建其他… / 新建文件夹、导入为 Gallery 文档…，建在这个文件夹里：newMenu.tsx，MF-17；docs/folders.md「New documents」）；···：这一行的菜单 */}
        {!renaming && (
          <div className="row-actions">
            <button className="row-act" data-tip={t('在这个文件夹里新建文档')} aria-label={t('在这个文件夹里新建文档')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={e => { e.stopPropagation(); openNewMenu(e.currentTarget, folderNewEntries(id, folder.path), { ownerKey, placement: 'right-start' }); }}><Icon name="plus" /></button>
            <button className="row-act" data-tip={t('改名、删除等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
          </div>
        )}
      </div>
      {open && (
        <div className="kids">
          <FolderLevelRows id={id} dir={folder.path} depth={depth + 1} expanded={expanded} current={current} />
        </div>
      )}
    </div>
  );
}

/**
 * 侧栏「单独打开的文件」（2b，docs/folders.md「Files opened by themselves」）：gallery open、gallery new 了一个不在任何添加的文件夹里的 .html，
 * 它单独登记、单独列在这里（不是一栏，没有文件夹的树），一行一个，和文件夹里文档的行一样（图标、名字、点开），悬停提示是它的完整路径；
 * 菜单只有复制路径、添加所在的文件夹、从侧边栏移除。它那一层（只有它自己）照文件夹的读法读一次，拿到页眉里的图标
 */
export function LooseRows({ ids, current }: { ids: string[]; current: string | null }) {
  const folders = useStore(workspaceStore, s => s.folders);
  const levels = useStore(foldersStore, s => s.levels);
  const shown = ids.filter(id => folders[id]?.loose);
  useEffect(() => {
    for (const id of shown) {
      const info = folders[id];
      learnFolderDocs(id, null, [looseDoc(id, info)]);
      if (levels[id]?.[''] === undefined) void loadLevel(id, '');
    }
  }, [shown.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {shown.map(id => {
        const level = levels[id]?.[''];
        const read = level && typeof level === 'object' && 'documents' in level ? level.documents[0] : undefined;
        return <FolderDocRow key={id} id={id} doc={read ?? looseDoc(id, folders[id])} depth={0} current={current} loose={folders[id]} />;
      })}
    </>
  );
}
const looseDoc = (id: string, info: FolderInfo): FolderEntryDoc => ({ id: bareFolderId(id), name: info.name, path: info.name, format: info.loose?.format ?? 'web-html' });

/** 文件名和它的扩展名（「周报.md」→「周报」「.md」；没有扩展名的整个是名字） */
export const splitName = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
};

/**
 * 文档那一行。认出的 Gallery 文档（单个 .html，2a）：行首是它页眉里的图标（文件里写的优先，没有时是 Gallery 文档的空白一页），名字是文件名、不带 .html
 * （照用户确认过的合集设计稿：Gallery 文档的行不写扩展名，Markdown 的写）；页眉里上传的图（assets/…，在文档旁边）经文件夹的媒体路由取。
 * 旧版 Gallery 文档（doc.html 加 doc.json 的文件夹，2b）：名字是那个文件夹的名字，行尾一个很淡的「旧版」，点开只能看；菜单只有复制给 Agent 的话、
 * 复制路径、在文件夹中显示，不能改名、换图标、拖动（迁移交给 Agent，定稿 9.7）
 */
/** realName：「全部文件」里的（A4）：名字是真实的文件名，Gallery 文档也带 .html；faded：在灰着的文件夹（.git、node_modules……）里 */
/**
 * expanded（只有「文档」那一栏的树给，FolderLevelRows）：这一行是一页（Gallery 文档、Markdown），能有子页面（docs/folders.md「Subpages」，S3）：
 * 悬停时 ··· 前面多一个 ＋（新建子页面：菜单和文件夹的 ＋ 一样，都建进和它同名的文件夹，没有就先建：newMenu.tsx pageNewEntries）；同名文件夹里有东西
 * （服务器给的 kids，count 大于 0，或者没有文档、但有侧栏列出的文件夹：kids.folders）时行首多一个展开箭头（和文件夹那一行的同一个 .row-chevron，同一处、同样大），展开的键是那个文件夹的键（folderKey），
 * 展开后它那一层（文件夹在前、文档在后，assets/ 不列）画在这一行下面。点标题照旧打开这一页，箭头、→ ← 才展开收起；收着时右边不写数字（它是页面，
 * 不是文件夹），里面有外部刚改了、读者还没看的照文件夹那样亮蓝点。拖动的钩子：data-page（能放进去成为子页面）、data-kids（同名文件夹的路径）、data-kids-count
 */
export function FolderDocRow({ id, doc, depth, current, loose, realName = false, faded = false, expanded, pages = true }: { id: string; doc: FolderEntryDoc; depth: number; current: string | null; loose?: FolderInfo; realName?: boolean; faded?: boolean; expanded?: Record<string, true>; pages?: boolean }) {
  const entry = `~${id}/${doc.id}`;
  const legacy = doc.format === 'gallery-legacy';
  const gallery = doc.format === 'gallery-html';
  const [stem, extension] = legacy ? [doc.name, ''] : gallery && !realName ? [splitName(doc.name)[0], ''] : splitName(doc.name);
  // 子页面：这一页能有（expanded 给了、是一页、不是单独打开的），它的同名文件夹（有时）和里面有没有东西
  const page = Boolean(expanded) && !loose && pages && isPageFormat(doc.format);
  const kids = page ? doc.kids : undefined;
  const hasKids = Boolean(kids && (kids.count > 0 || (kids.folders ?? 0) > 0));
  const kidsKey = kids ? folderKey(id, kids.dir) : null;
  const open = hasKids && Boolean(kidsKey && expanded?.[kidsKey]);
  const updated = useStore(updatesStore, unseen => (Boolean(unseen[entry]) && entry !== current)
    || (hasKids && !open && Object.keys(unseen).some(other => other !== current && other.startsWith(`~${id}/`) && (workspaceStore.get().reports[other]?.rel ?? '').startsWith(`${kids!.dir}/`))));
  const rowRef = useRef<HTMLDivElement>(null);
  const ownerKey = `row:folder:${entry}`;
  const picking = useIconPicking(ownerKey);
  const menuOpen = usePopoverOwner(ownerKey);
  const renaming = useRenaming(entry, 'folder');
  // 多选（usePick.tsx）：这一行的 key 是 doc:<文件 id>；单独打开的文件那一节的不能选
  const pick = usePick(loose ? null : id, loose ? null : `doc:${doc.id}`, doc.path);
  const entries = () => pickedMenu(rowRef.current) ?? folderRowMenu(id, { doc: doc.id, legacy, loose, format: doc.format, large: doc.large, kids: kids?.dir }, { path: doc.path, name: doc.name, renameKey: entry, pick: pickEntries(rowRef.current) });
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  // 打开着的这一篇以页面上报的图标为准（换了还没读回侧栏时），和 Gallery 文档的行一样
  const liveIcon = useSessionIcon(entry);
  const icon = liveIcon !== undefined ? liveIcon : doc.icon ?? null;
  // 打开着的这一篇里的多维表格列在这一行下面（SidebarDatabases.tsx）；其中一个整页开着时，当前项是它那一行，不是这一行，点这一行是退出整页
  const databases = useDatabaseRows(entry);
  const here = entry === current && databases.full === null;
  // intent（TB3）：Ctrl、⌘+点击和中键是新标签（桌面版，state/tabOpen.ts），直接开（同一个文件开着就换过去）；当前标签里先看是不是退出整页的多维表格
  const openPage = (intent: OpenIntent = 'replace') => { if (!renaming && (intent !== 'replace' || !leaveFull(entry))) void openReport(entry, { reveal: false, intent }); };
  const toggleKids = () => { if (kidsKey) toggleExpandedKey(kidsKey); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!renaming && pick.key(e)) return;
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!legacy && !loose && !pick.picking && renameOnF2(e, () => startRename(entry, 'folder'))) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPage(); }
    // 有子页面的一页：→ ← 展开、收起（和文件夹那一行一样；回车、空格照旧是打开这一页）
    else if (hasKids && kidsKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); setExpandedKey(kidsKey, e.key === 'ArrowRight'); }
  };
  // 更换图标（点行首的图标，和 Gallery 文档的行一样；docs/folders.md「The icon and the look」）：图标存在 Gallery 的数据目录（meta.json），
  // 不写进文件。这里只能选表情或图标（上传的图片在页眉的图标选择器里换），打开着的文档交给它的页面（commands.ts changeIcon）
  const onChangeIcon = () => {
    if (legacy) { openPage(); return; }
    const anchor = rowRef.current?.querySelector<HTMLElement>('.row-icon') ?? rowRef.current;
    if (!anchor) return;
    void openIconPicker({ anchor, owner: ownerKey, value: icon, pictures: false, onPick: value => void changeIcon({ kind: 'document', slug: entry }, value) });
  };
  // 图片图标：Markdown 的在文件夹的状态目录（图标路由），Gallery 文档的在它旁边（文件夹的媒体路由，按它写在页眉里的相对地址）
  const pictureSrc = (value: string) => (gallery ? `${projectBase(id)}${folderPictureUrl(doc.id, value)}` : `${projectBase(id)}/__gallery/folder/icon?value=${encodeURIComponent(value)}`);
  const iconInside = <span className="pg-icon">{icon?.startsWith('assets/')
    ? <img className="page-icon" src={pictureSrc(icon)} alt="" draggable={false} />
    : <PageIcon icon={icon ?? undefined} fallback={FORMAT_ICONS[doc.format] ?? 'page'} />}</span>;
  // 自己刚在外部改过（蓝点说它），还是收着的子页面里有（说里面）
  const ownUpdated = useStore(updatesStore, unseen => Boolean(unseen[entry])) && entry !== current;
  return (
    <div className={cls('node', open && 'open')}>
      <div
        ref={rowRef}
        className={cls('row folder-doc', hasKids && 'has-kids', here && 'selected', faded && 'entry-dim', (picking || menuOpen) && 'menu-open', picking && 'picking', renaming && 'renaming', pick.className)}
        {...rowGroup(stem + extension)}
        {...pick.attrs}
        aria-current={here ? 'page' : undefined}
        aria-expanded={hasKids ? open : undefined}
        style={{ '--depth': depth } as CSSProperties}
        data-id={entry}
        data-scope="folder"
        data-depth={depth}
        data-format={doc.format}
        data-path={doc.path}
        data-page={page ? '' : undefined}
        data-kids={kids?.dir}
        data-kids-count={kids ? kids.count : undefined}
        onClick={e => { if (pick.click(e)) return; if (!secondClick(e)) openPage(clickIntent(e)); }}
        {...middleOpens(how => openPage(how))}
        onDoubleClick={e => { if (!renaming && !pick.picking) ownTabOnDoubleClick(e, () => void openOwnTab({ kind: 'document', slug: entry })); }}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
      >
        {/* 有子页面时的展开箭头：和文件夹那一行的同一个（sidebar.css .row-chevron），点它只展开、收起，不打开这一页 */}
        {hasKids && (
          <button className="row-chevron" tabIndex={-1} aria-expanded={open} aria-label={open ? t('折叠') : t('展开')} onClick={e => { e.stopPropagation(); toggleKids(); }}>
            <Icon name="chevron" />
          </button>
        )}
        {pick.picking
          ? <PickCell picked={pick.picked} covered={pick.covered}>{iconInside}</PickCell>
          : <button className="row-icon" tabIndex={-1} aria-label={legacy ? t('打开') : t('更换图标')} data-tip={legacy ? undefined : t('更换图标')} onClick={e => { e.stopPropagation(); onChangeIcon(); }}>{iconInside}</button>}
        {renaming
          ? <RenameInput title={doc.name} label={t('文件名')} selection={[0, stem.length]} onSave={value => void renameFolderEntry(id, { doc: doc.id }, value, doc.name)} />
          : <div className="row-title" data-tip-cut={loose ? undefined : ''} data-tip={loose?.loose?.file}>{stem}{extension && <span className="row-ext">{extension}</span>}</div>}
        {legacy && <span className="row-tag row-legacy" data-tip={t('旧版 Gallery 文档：只能看，可以让 Agent 迁移成单个 .html')}><span>{t('旧版')}</span></span>}
        {updated && !renaming && <span className="row-new" role="img" aria-label={ownUpdated ? t('刚在外部修改过') : t('里面有文档刚在外部修改过')} />}
        {!renaming && (
          <div className="row-actions">
            {/* ＋（一页才有）：新建子页面的菜单（和文件夹的 ＋ 一样的几项，第一项和这一页同类），都建进它的同名文件夹（newMenu.tsx pageNewEntries） */}
            {page && <button className="row-act" data-tip={t('新建子页面')} aria-label={t('新建子页面')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={e => { e.stopPropagation(); openNewMenu(e.currentTarget, pageNewEntries(id, doc), { ownerKey, placement: 'right-start' }); }}><Icon name="plus" /></button>}
            <button className="row-act" data-tip={legacy ? t('复制给 Agent 的话、复制路径…') : t('改名、删除等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
          </div>
        )}
      </div>
      <DatabaseRows entry={entry} rows={databases} depth={depth + 1} />
      {/* 展开着的子页面：同名文件夹那一层（先列多维表格，它们是这一页自己的） */}
      {open && kids && (
        <div className="kids">
          <FolderLevelRows id={id} dir={kids.dir} depth={depth + 1} expanded={expanded!} current={current} />
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { rowGroup, treeRow } from './rowGroup';
import { FileIcon, Icon, parentName, pictureIconUrl } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, togglePopover, usePopoverOwner, type PopoverOptions } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { openOwnTab, openReport } from '../../state/navigation';
import { clickIntent, middleOpens, ownTabOnDoubleClick } from '../../state/tabOpen';
import type { OpenIntent } from '../../state/tabs';
import { openElsewhereEntries } from './openMenus';
import { updatesStore } from '../../state/updates';
import { followFolders, folderKey, foldersStore, loadLevel, warmBin } from '../../state/folders';
import { setAllFiles, setExpandedKey, toggleExpandedKey } from '../../state/tree';
import { useColumnLevels, useColumnModel, useDrawnAll } from '../../state/treeModel';
import { gapKind, type TreeRow } from '../../../../shared/tree-rows.mjs';
import { shortPath } from '../../../../shared/short-path.mjs';
import { useColumnWindow } from './columnWindow';
import { EntryDirRow, EntryFileRow, registerNamed } from './SidebarAllFiles';
import type { EntryFile, EntryFolder } from '../../workspace/api';
import { LeftoversNote } from './LeftoversNote';
import { ColumnUnread } from './UnreadFolders';
import { addLooseFolder, changeFolderIcon, changeIcon, chooseFolderRoot, copyFolderPath, copyLoosePath, copyMigrationAsk, duplicateFolderDoc, forgetLooseFile, openFolderPath, renameFolderEntry, revealFolderPath, toggleFavorite, trashFolderEntry } from '../../workspace/commands';
import { RenameInput, renameOnF2, secondClick, startRename, useRenaming, type RenameScope } from './RenameInput';
import { useSessionIcon } from '../report/useSessionTitle';
import { openIconPicker, useIconPicking } from './iconPicker';
import type { FolderCoverage, FolderEntryDir, FolderEntryDoc, FolderExtras, FolderInfo, FolderNamedDoc, GapKind } from '../../workspace/types';
import { onePick, trashPicks } from '../../workspace/batch';
import { learnFolderDocs, workspaceStore } from '../../workspace/store';
import { bareFolderId } from '../../../../shared/project-id.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import { addToCollectionEntry, collectionsShown, referencedFoot, type WithDoc } from './collectionMenus';
import { folderNewEntries, openNewMenu, pageNewEntries } from './newMenu';
import { convertEntry } from './convertMenu';
import { DatabaseRow, DatabaseRows, leaveFull, useDatabaseRows } from './SidebarDatabases';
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
 * 页面那一行（服务器说 paired 的文件夹这里不画；页面那一行的箭头、＋、展开见 FolderDocRow）；拖到页面中间成为它的子页面（useTreeDnd.ts）
 * 一栏画成一个扁平的列表（0.5.2 文件树 ④，ColumnRows）：这一栏的行模型（state/treeModel.ts，src/shared/tree-rows.mjs）一行一个元素，
 * 谁也不套在谁里面，往里缩按 --depth；展开了还没读到的层由模型说、这里读（useColumnLevels），不再靠哪一层的组件挂上。label：这一栏的名字（树的 aria-label）
 */
export function FolderRows({ id, info, current, label }: { id: string; info: FolderInfo | undefined; current: string | null; label?: string }) {
  useEffect(() => { followFolders(); }, []);
  // 「全部文件」（A4，SidebarAllFiles.tsx）：磁盘上真实的文件夹和文件；默认是「文档」。画的是哪一种（state/treeModel.ts useDrawnAll）：
  // 刚换过去、新的那一种要画的层还没读好时照旧画原来的，读好再整栏一次换过去（不先缩成「正在读取文件夹…」再撑开）
  const all = useDrawnAll(id);
  if (!info) return null;
  if (!info.there) return <div className="sb-note inset folder-note one-line" data-tip={info.root}>{t('找不到这个文件夹')}</div>; // 路径在提示里，栏里不写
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
  // 换了「文档 / 全部文件」整栏重新画（两种行是两套组件，原来也是整个换掉）
  return <ColumnRows key={all ? 'all' : 'documents'} id={id} all={all} current={current} label={label} />;
}

/**
 * 一栏的行（文件树 ④ 的扁平行，docs/workbench.md「Local folder columns」）：模型里的每一行一个元素，
 * 都在 .folder-rows（role="tree"）里、彼此并列；文件夹、文档、文件、多维表格、说明各是一种行，自己不带下一层。外观和原来套着画的一个像素都不差
 * （行之间照旧 1px，说明的上下边距照旧，箭头转向看行上的 aria-expanded）。同一篇一时出现在两层里（外部移动后旧的那层还没重读）时，后一个的 key 带 #2。
 * 迁移留下的旧资料（LeftoversNote.tsx）：「文档」视图最上面一张只给一次的小卡片；「全部文件」照磁盘列出，不提示。栏底是「其他文件 / 隐藏文件」
 * 视口窗口（0.5.2 文件树 ⑤，columnWindow.ts）：超过 300 行时只画看得见的几行和前后各 8 行，每一行外面的 .row-slot 绝对定位在它的位置上，.folder-rows 撑着整栏的高度；
 * 300 行以下 .row-slot 是 display: contents（不生成盒子，排版和原来一样），过了 300 行同一个元素换成定位，行不重新挂载、焦点不丢。分页的层没读到的行画成等着的行（WaitRow）
 */
function ColumnRows({ id, all, current, label }: { id: string; all: boolean; current: string | null; label?: string }) {
  const model = useColumnModel(id);
  useColumnLevels(id, model, all);
  const boxRef = useRef<HTMLDivElement>(null);
  const shown = useColumnWindow(id, model, all, boxRef);
  return (
    <>
      {!all && <LeftoversNote id={id} />}
      <div ref={boxRef} className={cls('folder-rows', shown.windowed && 'windowed')} role="tree" aria-label={label} style={shown.windowed ? { height: shown.height } : undefined}>
        {shown.units.map(unit => (
          <div key={unit.key} className="row-slot" style={shown.windowed ? { top: unit.top } : undefined}>
            {unit.slot !== undefined ? <WaitRow row={unit.row} /> : <ColumnRow id={id} row={unit.row} all={all} current={current} />}
          </div>
        ))}
      </div>
      <ScopeToggle id={id} all={all} />
    </>
  );
}

/** 分页的层里还没读到的一行（模型的 hole，一行一个）：和别的行一样高、一样往里缩，一个淡灰的图标位和一段淡灰的条，不能选、不能拖、不能点（没有 data-pick、data-scope） */
function WaitRow({ row }: { row: TreeRow }) {
  return (
    <div className={cls('row row-wait', row.dim && 'entry-dim')} style={{ '--depth': row.depth } as CSSProperties} aria-hidden="true">
      <span className="row-wait-icon" />
      <span className="row-wait-bar" />
    </div>
  );
}

/**
 * 模型里的一行画成哪一种行（「文档」的文件夹、文档；「全部文件」的文件夹、文件、登记过的文件；打开着的那一篇的多维表格；说明）。
 * 不列的模型已经去掉了：放附件的 assets/（5a-B，里面的 .html、.md 也不当作文档列；文件照旧在，链接、图片照旧能用）、和一页成对的同名文件夹、正在移到回收站的
 */
function ColumnRow({ id, row, all, current }: { id: string; row: TreeRow; all: boolean; current: string | null }) {
  if (row.kind === 'dir') return all
    ? <EntryDirRow id={id} folder={row.item as EntryFolder} depth={row.depth} open={row.expanded} dim={Boolean(row.dim)} />
    : <FolderDirRow id={id} folder={row.item as FolderEntryDir} depth={row.depth} open={row.expanded} current={current} />;
  if (row.kind === 'doc') return all
    ? <FolderDocRow id={id} doc={row.item as FolderEntryDoc | FolderNamedDoc} depth={row.depth} current={current} realName faded={Boolean(row.dim)} />
    : <FolderDocRow id={id} doc={row.item as FolderEntryDoc | FolderNamedDoc} depth={row.depth} current={current} page={Boolean(row.page)} open={row.expanded} />;
  if (row.kind === 'file') return <EntryFileRow id={id} file={row.item as EntryFile} depth={row.depth} current={current} dim={Boolean(row.dim)} />;
  if (row.kind === 'db') return <ColumnDatabaseRow id={id} doc={row.id ?? ''} database={row.db ?? ''} depth={row.depth} />;
  return <NoteRow id={id} row={row} all={all} />;
}

/** 打开着的那一篇的一个多维表格（SidebarDatabases.tsx）：名字和整页开着的是哪一个是页面报的；在树里是一项（treeitem，比文档深一级） */
function ColumnDatabaseRow({ id, doc, database, depth }: { id: string; doc: string; database: string; depth: number }) {
  const entry = `~${id}/${doc}`;
  const rows = useDatabaseRows(entry);
  const one = rows.list.find(each => each.key === database);
  return one ? <DatabaseRow entry={entry} one={one} depth={depth} selected={rows.full === one.key} level={depth + 1} /> : null;
}

/**
 * 一栏里的一句说明（模型的 note 行，不能选、不能拖）：一层读了一阵还一行都没有（0.8 秒才说，state/treeModel.ts watchLate）、一层读不出来、这里没有能列的、没读到的文件夹（FolderGaps 的几行）、
 * 「全部文件」一层没列全。字和样子照原来各层自己画的
 */
function NoteRow({ id, row, all }: { id: string; row: TreeRow; all: boolean }) {
  const depth = { '--depth': row.depth } as CSSProperties;
  switch (row.note) {
    case 'loading': return <div className={cls('sb-note inset wait', row.depth > 0 && 'folder-direct')} style={depth}>{t('正在读取文件夹…')}</div>;
    case 'error': return <div className="sb-note inset folder-note one-line" style={depth} data-tip={row.error ?? undefined}>{t('这个文件夹读不出来')}</div>;
    case 'empty': return <div className="sb-note inset folder-note">{all ? t('这个文件夹是空的') : t('这里没有 Gallery 能打开的文件（Markdown、HTML、Excel、CSV、JSONL、文本）')}</div>;
    case 'cut': return <div className="sb-note inset entry-cut" style={depth}>{row.more ? t('还有至少 {0} 项没有列出', (row.cut ?? 0).toLocaleString()) : t('还有 {0} 项没有列出', (row.cut ?? 0).toLocaleString())}</div>;
    // 展开的一层自己读失败了（③，docs/folders.md「Scanning」，coverage.direct）：没有权限、读不出来。钩子：.folder-direct[data-direct]
    case 'direct-failed': return <div className="sb-note inset folder-note folder-direct one-line" data-direct="failed" data-tip-cut="" style={depth}>{(row.coverage as FolderCoverage | undefined)?.reason === 'denied' ? t('没有权限读取这个文件夹') : t('这个文件夹读不出来')}</div>;
    default: return row.coverage && row.note?.startsWith('gaps-') ? <FolderGap id={id} coverage={row.coverage as FolderCoverage} kind={row.note.slice(5) as GapKind | 'root'} /> : null;
  }
}

/**
 * 栏底的「其他文件 / 隐藏文件」（0.5.2，排查记录 1.3，docs/workbench.md「Local folder columns」）：这一栏的最后一行下面一个淡灰的文字按钮，没有边框和底，悬停时灰底。
 * 「文档」里，「全部文件」能多列出东西时（服务器在第一层说 extras 是 yes，还没读完、不知道时 unknown）是「其他文件」，点它打开这一栏的「显示全部文件」；
 * 两边列的一样（extras 是 no）就没有它。「全部文件」里一直是「隐藏文件」（第一层读到时和各行一起出来），点它换回只列文档：只是换回这一栏的视图，磁盘上的文件、已经开着的标签和别的设置都不动。
 * 和栏菜单里的「显示全部文件」开关是同一个设置（state/tree.ts setAllFiles），谁改了另一个都跟着变。钩子：.sb-extras[data-extras="more" | "hide"]
 */
function ScopeToggle({ id, all }: { id: string; all: boolean }) {
  const extras: FolderExtras | undefined = useStore(foldersStore, s => { const root = s.levels[id]?.['']; return root && typeof root === 'object' && 'documents' in root ? root.extras : undefined; });
  const read = useStore(foldersStore, s => { const root = s.entries[id]?.['']; return root !== undefined && root !== 'loading'; });
  // 悬停提示一句短话（用户 2026-12-21）：「其他文件」是「显示本地的全部文件」（extras 是 yes 还是 unknown 都一样），「隐藏文件」是「只显示要求的格式」
  if (all) return read && <button type="button" className="sb-extras" data-extras="hide" data-tip={t('只显示要求的格式')} onClick={() => setAllFiles(id, false)}>{t('隐藏文件')}</button>;
  if (extras !== 'yes' && extras !== 'unknown') return null;
  return <button type="button" className="sb-extras" data-extras="more" data-tip={t('显示本地的全部文件')} onClick={() => setAllFiles(id, true)}>{t('其他文件')}</button>;
}

/**
 * 文档那一行行首的格式图标（没有自己的图标时）：Markdown 一页带字；认出的 Gallery 文档（单个 .html，2a）和 Gallery 文档栏里的一样，空白的一页（page）；
 * 没认出的 .html 是网页（地球，2b；P5 起原来是代码文件的图标）；CSV、JSONL；纯文本（MF-1：.txt、.log 一个 T，JSON 角上一对花括号，YAML 两根滑杆）；
 * LaTeX 的源文件（.tex、.bib、.sty 等）一页纸中间一个 Σ；旧版 Gallery 文档（doc.html 加 doc.json 的文件夹，2b）一个装着一页纸的文件夹
 */
export const FORMAT_ICONS: Record<string, IconName> = { markdown: 'fileText', 'gallery-html': 'page', 'web-html': 'web', csv: 'fileTable', xlsx: 'sheets', jsonl: 'fileBraces', text: 'fileType', json: 'fileBracesCorner', yaml: 'fileSliders', latex: 'fileSigma', code: 'fileCode', 'gallery-legacy': 'folderDoc' };

/** 每一类在提示里说出路径的最多几个，长的路径中间截短（shared/short-path.mjs）；多的说「等」 */
const GAPS_NAMED = 3;
/**
 * 一栏没读全（①，docs/folders.md「What a read did not reach」，docs/workbench.md「Local folder columns」）：第一层最后，每一类没读到的一行淡灰的字
 * （模型的 gaps-<类> 说明行，tree-rows.mjs gapNotes：一类一行，这里画其中一类）。永远只占一行，栏里不写路径：没有权限、读不出来的说几个，
 * 是哪些在提示里（最浅的几个），点开一张小卡片全列出来（UnreadFolders.tsx，0.5.5）；没有权限、别的读错（读的时候没了、盘不在、读出错）
 * 各一行，budget（文件夹没有尽头的盘，套得太深或者太多）侧栏不说，点开照样读。根本身没读到（kind 是 root）只说这一句，代替
 * 「这里没有…」。用户的话，不说 cut、partial。钩子：.folder-gaps[data-kind]（denied、other、root）
 */
function FolderGap({ id, coverage, kind }: { id: string; coverage: FolderCoverage; kind: GapKind | 'root' }) {
  const gaps = coverage.gaps ?? [];
  const owner = `gaps:${id}:${kind}`;
  const open = usePopoverOwner(owner);
  const name = useStore(workspaceStore, ws => ws.meta.groups.find(group => group.folder === id)?.title || ws.folders[id]?.name || '');
  if (kind === 'root') {
    const root = gaps.find(gap => gap.path === '');
    return <div className="sb-note inset folder-note folder-gaps one-line" data-kind="root" data-reason={root?.reason} data-tip-cut="">{root?.reason === 'denied' ? t('没有权限读取这个文件夹') : t('这个文件夹读不出来')}</div>;
  }
  const count = Object.entries(coverage.reasons ?? {}).filter(([reason]) => gapKind(reason) === kind).reduce((sum, [, n]) => sum + (n ?? 0), 0);
  const known = gaps.filter(gap => gapKind(gap.reason) === kind);
  const named = known.slice(0, GAPS_NAMED).map(gap => shortPath(gap.path)).join(t('、'));
  const tip = count > Math.min(GAPS_NAMED, known.length) ? t('{0} 等', named) : named;
  const [text, sub] = kind === 'denied'
    ? [t('有 {0} 个文件夹没有权限读取', count.toLocaleString()), t('Gallery 没有权限读取这些文件夹，里面的文档没有列在这里')]
    : [t('有 {0} 个文件夹读不出来', count.toLocaleString()), t('读的时候出了错，里面的文档没有列在这里')];
  const list = (e: MouseEvent<HTMLElement>) => togglePopover({
    anchor: e.currentTarget, ownerKey: owner, menu: true, className: 'controlled unread-list',
    content: close => <ColumnUnread id={id} kind={kind} known={known} count={count} place={name} onDone={close} />,
  });
  return <button type="button" className="sb-note inset folder-gaps one-line" data-kind={kind} data-tip={open ? undefined : tip} data-sub={open ? undefined : sub} aria-haspopup="menu" aria-expanded={open} onClick={list}>{text}</button>;
}

/**
 * 文档行的 ··· 和右键共用四组。多选入口放在第一组，三个子菜单放在第三组，回收区单列。
 * 顶栏星标管理收藏，收藏区自己的行保留取消收藏。文件夹、单独打开的文件和旧版文档保留各自的操作。
 * 新建（Gallery 文档、Markdown、新建其他…、新建文件夹）和导入为 Gallery 文档… 不在这里：MF-17 起它们在文件夹那一行和栏头的 ＋ 弹出的菜单里（newMenu.tsx）。
 * known：还没有文件 id 的一篇（0.5.4，docs/folders.md「Files used」）：菜单照样马上打开、一样的几项，选了要文件 id 的那一项才按路径登记（known），再做；移到回收站不用登记。
 * 没有头、没有更换图标（行首的图标自己就是按钮）。renameScope：重命名在哪一行上原地改（文件夹那一栏里的是 folder，收藏里的那一行是 fav：SidebarFavorites.tsx）
 */
export function folderRowMenu(id: string, target: { doc?: string; dir?: string; known?: Known; legacy?: boolean; loose?: FolderInfo; format?: string; large?: boolean; kids?: string }, { path, name, renameKey, renameScope = 'folder', pick = [] }: { path: string; name: string; renameKey: string; renameScope?: RenameScope; pick?: MenuEntry[] }): MenuEntry[] {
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
  const known = target.known;
  const file: string | WithDoc | undefined = target.doc ?? (known && (act => known(one => act(one.id))));
  const collected = file && collectionsShown();
  const entry = target.doc ? `~${id}/${target.doc}` : null;
  // 这一篇是哪种（行给的，收藏里的那一行没给时按侧栏读到的）：Gallery 文档和 Markdown 能创建副本（5a-B）
  const format = entry !== null ? target.format ?? workspaceStore.get().reports[entry]?.format : known ? target.format : undefined;
  const copyable = format === 'gallery-html' || format === 'markdown';
  // 大文件（CSV 只剩转 Excel）和没有转换目标的格式不显示转换子菜单。
  const large = Boolean(target.large ?? (entry !== null && workspaceStore.get().reports[entry]?.large));
  const convert = file ? convertEntry(id, file, format, name, large, t('转换为其他格式')) : null;
  warmBin(id);
  const rename: MenuEntry = { icon: 'rename', label: t('重命名'), tip: t('改的是文件名，别的文档里指向它的链接可以一并更新'), onSelect: () => (known ? known(one => startRename(`~${id}/${one.id}`, renameScope)) : startRename(renameKey, renameScope)) };
  const copyPath: MenuEntry = { icon: 'fileCode', label: t('复制路径'), tip: dir !== undefined ? t('这个文件夹在电脑上的位置') : t('这份文档在电脑上的位置，可以直接告诉 Agent'), onSelect: () => copyFolderPath(id, path) };
  // 文件夹那一行和栏标题的菜单说一样的话、做一样的事：打开到它里面（用户 2026-12-27）；文件是打开它所在的文件夹、选中它
  const reveal: MenuEntry = dir !== undefined
    ? { icon: 'folder', label: t('打开本地文件夹'), onSelect: () => void openFolderPath(id, path) }
    : { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(id, path) };
  const trash: MenuEntry = { icon: 'trash', label: dir !== undefined ? t('移到回收站') : t('移到回收区'), tip: dir !== undefined ? t('移走整个文件夹，包含侧栏没列出的文件，可以撤销') : t('按回收区设置移走，可以撤销'), danger: true, onSelect: () => {
    // 还没有文件 id 的：按路径移走，不为删它登记；Markdown 的一篇旁边可能有子页面，先登记，照平常的问
    if (!known) void trashFolderEntry(id, target, name, path);
    else if (format === 'markdown') known(one => void trashFolderEntry(id, { doc: one.id }, name, path), false);
    else void trashPicks(onePick(id, 'file', path), { confirm: false });
  } };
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
    ...(copyable ? [{ icon: 'duplicate' as const, label: t('创建副本'), tip: t('在同一个文件夹里复制一份'), onSelect: () => (known ? known(one => void duplicateFolderDoc(id, one.id)) : void duplicateFolderDoc(id, target.doc!)) }] : []),
    ...(entry !== null ? openElsewhereEntries({ kind: 'document', slug: entry })
      : known ? openElsewhereEntries({ kind: 'document', slug: `~${id}/${path}` }, { use: act => known(one => act({ kind: 'document', slug: `~${id}/${one.id}` }), false) }) : []),
    reveal,
    { kind: 'sep' },
    ...(collected ? [addToCollectionEntry(file, name)] : []),
    moveToEntry(id, 'doc', path, target.doc, target.kids),
    ...(convert ? [convert] : []),
    { kind: 'sep' },
    trash,
    ...(collected && entry !== null ? referencedFoot(entry) : []),
  ];
}
/** 还没有文件 id 的一篇：先按路径登记，再用它做 act（read：侧栏那一层也重新读到了再做，要在那一行上接着做的事用） */
type Known = (act: (one: FolderEntryDoc) => void, read?: boolean) => void;

/**
 * 多选（docs/workbench.md「Choosing several」）在文档菜单第一组、文件夹菜单第三组（本地文件夹那一栏的行才有：它们带 data-pick；收藏、合集、单独打开的文件的没有）：
 * 不在这一栏的多选里时是「选择多个」（进多选，选上这一行）；在里面、这一行没选上时是「选择」和「全选」（这一栏看得见的都选上），选上了的、
 * 随选中的文件夹一起的只有「全选」（选中的行上的整批菜单是 batch-ui 的）。row：开菜单的那一行（只读它的栏和 key，选什么由这一栏的行模型答：state/selection.ts）
 */
export function pickEntries(row: HTMLElement | null): MenuEntry[] {
  const pick = row?.dataset.pick;
  const column = row?.closest<HTMLElement>('.section[data-folder]')?.dataset.folder;
  if (!row || !pick || !column) return [];
  const state = selectionStore.get();
  if (!pickingIn(column, state)) return [{ icon: 'tTodo', label: t('选择多个'), tip: t('选几项一起移动或删除；Shift+点击连选，Esc 退出'), onSelect: () => startPicking(column, pick) }];
  const all: MenuEntry = { icon: 'tTodo', label: t('全选'), tip: t('这一栏里看得见的都选上（收着的文件夹里的不算）'), onSelect: () => pickAll(column) };
  if (state.set.has(pick) || coveredIn(column, row.dataset.path ?? '', state)) return [all];
  return [{ icon: 'check', label: t('选择'), onSelect: () => pickRow(column, pick) }, all];
}

/** 「文档」里文件夹那一行（一栏的扁平行里的一行，下一层是模型里它后面的几行）：open 是它展开着（模型说的） */
function FolderDirRow({ id, folder, depth, open, current }: { id: string; folder: FolderEntryDir; depth: number; open: boolean; current: string | null }) {
  const key = folderKey(id, folder.path);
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
  const iconInside = <span className="pg-icon"><FileIcon icon={folder.icon} fallback="folderClosed" file={{ name: folder.name, folder: true, open, parent: parentName(folder.path) }} /></span>;
  return (
    <div
      ref={rowRef}
      className={cls('row has-kids folder-dir', (picking || menuOpen) && 'menu-open', picking && 'picking', renaming && 'renaming', pick.className)}
      {...treeRow(folder.name, 'toggle', depth)}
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
      {/* 收着时右边不写数字（0.5.2，用户 2026-12-21：要和显示不显示全部文件对上，费时就整个去掉。原来数的只是「文档」列出的，
          「全部文件」要数就得把扫描跳过的文件夹都读一遍，所以去掉了；合集收着时的数字照旧） */}
      {updated && !renaming && <span className="row-new" role="img" aria-label={t('里面有文档刚在外部修改过')} />}
      {/* ＋：弹「新建」菜单（Gallery 文档第一项、Markdown、新建其他… / 新建文件夹、导入为 Gallery 文档…，建在这个文件夹里：newMenu.tsx，MF-17；docs/folders.md「New documents」）；···：这一行的菜单 */}
      {!renaming && (
        <div className="row-actions">
          <button className="row-act" data-tip={t('在这个文件夹里新建文档')} aria-label={t('在这个文件夹里新建文档')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={e => { e.stopPropagation(); openNewMenu(e.currentTarget, folderNewEntries(id, folder.path), { ownerKey, placement: 'right-start' }); }}><Icon name="plus" /></button>
          <button className="row-act" data-tip={t('改名、删除等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
        </div>
      )}
    </div>
  );
}

/**
 * 侧栏「临时文件」里单独打开的文档（2b，docs/folders.md「Files opened by themselves」；0.5.2 以前那一节叫「单独打开的文件」）：gallery open、gallery new 了一个
 * 不在任何添加的文件夹里的 .html，它单独登记、列在那一节里（不是一栏，没有文件夹的树），一行一个，和文件夹里文档的行一样（图标、名字、点开），悬停提示是它的完整路径；
 * 菜单只有复制路径、添加所在的文件夹、从侧边栏移除。它那一层（只有它自己）照文件夹的读法读一次，拿到页眉里的图标。faded：它的文件找不到了（灰着，SidebarLoose.tsx 点开「N 个找不到的文件」时）
 */
export function LooseRows({ ids, current, faded = false }: { ids: string[]; current: string | null; faded?: boolean }) {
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
        const doc = read?.id === undefined ? looseDoc(id, folders[id]) : read;
        return <LooseRow key={id} id={id} doc={doc} current={current} loose={folders[id]} faded={faded} />;
      })}
    </>
  );
}
/** 「临时文件」里的一篇：它那一行，打开着时下面是它的多维表格（这一节不是一栏，照旧是 .node 里一行加 .db-rows） */
function LooseRow({ id, doc, current, loose, faded }: { id: string; doc: FolderEntryDoc; current: string | null; loose: FolderInfo; faded: boolean }) {
  const entry = `~${id}/${doc.id}`;
  const databases = useDatabaseRows(entry);
  return (
    <div className="node">
      <FolderDocRow id={id} doc={doc} depth={0} current={current} loose={loose} faded={faded} />
      <DatabaseRows entry={entry} rows={databases} depth={1} />
    </div>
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
 * page（只有「文档」那一栏给，模型的 page：那一层没关子页面、这一篇是一页）：这一行是一页（Gallery 文档、Markdown），能有子页面（docs/folders.md「Subpages」，S3）：
 * 悬停时 ··· 前面多一个 ＋（新建子页面：菜单和文件夹的 ＋ 一样，都建进和它同名的文件夹，没有就先建：newMenu.tsx pageNewEntries）；同名文件夹里有东西
 * （服务器给的 kids，count 大于 0，或者没有文档、但有侧栏列出的文件夹：kids.folders）时行首多一个展开箭头（和文件夹那一行的同一个 .row-chevron，同一处、同样大），展开的键是那个文件夹的键（folderKey），
 * 展开后它那一层（文件夹在前、文档在后，assets/ 不列）画在这一行下面（模型里它后面的几行；open 是它展开着）。点标题照旧打开这一页，箭头、→ ← 才展开收起；收着时右边不写数字（它是页面，
 * 不是文件夹），里面有外部刚改了、读者还没看的照文件夹那样亮蓝点。拖动的钩子：data-page（能放进去成为子页面）、data-kids（同名文件夹的路径）、data-kids-count。
 * 打开着的这一篇的多维表格：一栏里是模型里它后面的几行（ColumnDatabaseRow），「临时文件」里是 LooseRow 画在它下面
 * 还没有文件 id 的（FolderNamedDoc，0.5.4：先按名字列出来的，docs/folders.md「A level from its names」；很大的文件夹里没用到的 JSON、YAML、文本，「Files used」）：
 * 同一行、同一个样子；点它、改名、换图标、从菜单里选了什么时先按路径登记（known），再照平常的做；打开菜单不登记，拖动放下时才登记（useTreeDnd.ts）
 */
export function FolderDocRow({ id, doc: given, depth, current, loose, realName = false, faded = false, page: canPage = false, open: shown = false }: { id: string; doc: FolderEntryDoc | FolderNamedDoc; depth: number; current: string | null; loose?: FolderInfo; realName?: boolean; faded?: boolean; page?: boolean; open?: boolean }) {
  const named = given.id === undefined;
  const doc: FolderEntryDoc = named ? { ...given, id: '' } : given;
  const entry = `~${id}/${doc.id || doc.path}`;
  const legacy = doc.format === 'gallery-legacy';
  const gallery = doc.format === 'gallery-html';
  const [stem, extension] = legacy ? [doc.name, ''] : gallery && !realName ? [splitName(doc.name)[0], ''] : splitName(doc.name);
  // 子页面：这一页能有（「文档」那一栏说它是一页、不是单独打开的），它的同名文件夹（有时）和里面有没有东西
  const page = canPage && !loose;
  const kids = page ? doc.kids : undefined;
  const hasKids = Boolean(kids && (kids.count > 0 || (kids.folders ?? 0) > 0));
  const kidsKey = kids ? folderKey(id, kids.dir) : null;
  const open = hasKids && shown;
  const updated = useStore(updatesStore, unseen => (Boolean(unseen[entry]) && entry !== current)
    || (hasKids && !open && Object.keys(unseen).some(other => other !== current && other.startsWith(`~${id}/`) && (workspaceStore.get().reports[other]?.rel ?? '').startsWith(`${kids!.dir}/`))));
  const rowRef = useRef<HTMLDivElement>(null);
  const ownerKey = `row:folder:${entry}`;
  const picking = useIconPicking(ownerKey);
  const menuOpen = usePopoverOwner(ownerKey);
  const renaming = useRenaming(entry, 'folder');
  // 多选（usePick.tsx）：这一行的 key 是 doc:<文件 id>，还没有 id 的是 file:<路径>（登记了选着的跟着换：state/selection.ts watch）；单独打开的文件那一节的不能选
  const pick = usePick(loose ? null : id, loose ? null : named ? `file:${doc.path}` : `doc:${doc.id}`, doc.path);
  /** 用有文件 id 的这一篇做 use：还没有的先按路径登记（read：这一层也重新读到了再做，要在这一行上接着做的事用）；登记不了时说一句，不做 */
  const known: Known = (use, read = true) => {
    if (!named) { use(doc); return; }
    void registerNamed(id, doc.path, read).then(one => { if (one) use(one); });
  };
  const entriesOf = (one: FolderEntryDoc) => pickedMenu(rowRef.current) ?? folderRowMenu(id, { ...(one.id ? { doc: one.id } : { known }), legacy, loose, format: one.format, large: one.large, kids: kids?.dir }, { path: doc.path, name: doc.name, renameKey: `~${id}/${one.id}`, pick: pickEntries(rowRef.current) });
  const menuAt = (anchor: HTMLElement, at: Pick<PopoverOptions, 'placement' | 'point'>) => {
    // 菜单马上打开，不为它登记；.html 的名字说不出它是不是 Gallery 文档（菜单不一样），先问
    if (!named || doc.format !== 'web-html' || pickedMenu(rowRef.current)) { openMenu(anchor, entriesOf(doc), { ...at, ownerKey }); return; }
    known(one => { if (anchor.isConnected) openMenu(anchor, entriesOf(one), { ...at, ownerKey: `row:folder:~${id}/${one.id}` }); });
  };
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); menuAt(e.currentTarget, { placement: 'right-start' }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    menuAt(e.currentTarget, { point: { x: e.clientX, y: e.clientY } });
  };
  // 打开着的这一篇以页面上报的图标为准（换了还没读回侧栏时），和 Gallery 文档的行一样
  const liveIcon = useSessionIcon(entry);
  const icon = liveIcon !== undefined ? liveIcon : doc.icon ?? null;
  // 打开着的这一篇里的多维表格列在这一行下面（SidebarDatabases.tsx；一栏里是模型的行，「临时文件」里是 LooseRow）；其中一个整页开着时，当前项是它那一行，不是这一行，点这一行是退出整页
  const databases = useDatabaseRows(entry);
  const here = entry === current && databases.full === null;
  // intent（TB3）：Ctrl、⌘+点击和中键是新标签（桌面版，state/tabOpen.ts），直接开（同一个文件开着就换过去）；当前标签里先看是不是退出整页的多维表格
  const openPage = (intent: OpenIntent = 'replace') => {
    if (named) { known(one => void openReport(`~${id}/${one.id}`, { reveal: false, intent }), false); return; }
    if (!renaming && (intent !== 'replace' || !leaveFull(entry))) void openReport(entry, { reveal: false, intent });
  };
  const toggleKids = () => { if (kidsKey) toggleExpandedKey(kidsKey); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!renaming && pick.key(e)) return;
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!legacy && !loose && !pick.picking && renameOnF2(e, () => known(one => startRename(`~${id}/${one.id}`, 'folder')))) return;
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
    known(one => void openIconPicker({ anchor, owner: `row:folder:~${id}/${one.id}`, value: named ? one.icon ?? null : icon, pictures: false, onPick: value => void changeIcon({ kind: 'document', slug: `~${id}/${one.id}` }, value) }));
  };
  const picture = pictureIconUrl(icon, { folder: id, file: doc.id, format: doc.format });
  const iconInside = <span className="pg-icon">{picture
    ? <img className="page-icon" src={picture} alt="" draggable={false} />
    : <FileIcon icon={icon ?? undefined} fallback={FORMAT_ICONS[doc.format] ?? 'page'} file={{ name: doc.name, parent: parentName(doc.path) }} />}</span>;
  // 自己刚在外部改过（蓝点说它），还是收着的子页面里有（说里面）
  const ownUpdated = useStore(updatesStore, unseen => Boolean(unseen[entry])) && entry !== current;
  return (
    <div
      ref={rowRef}
      className={cls('row folder-doc', hasKids && 'has-kids', here && 'selected', faded && 'entry-dim', (picking || menuOpen) && 'menu-open', picking && 'picking', renaming && 'renaming', pick.className)}
      {...(loose ? rowGroup(stem + extension) : treeRow(stem + extension, 'open', depth))}
      {...pick.attrs}
      aria-current={here ? 'page' : undefined}
      aria-expanded={hasKids ? open : undefined}
      style={{ '--depth': depth } as CSSProperties}
      data-id={entry}
      data-scope="folder"
      data-named={named ? '' : undefined}
      data-depth={depth}
      data-format={doc.format}
      data-path={doc.path}
      data-page={page ? '' : undefined}
      data-kids={kids?.dir}
      data-kids-count={kids ? kids.count : undefined}
      onClick={e => { if (pick.click(e)) return; if (!secondClick(e)) openPage(clickIntent(e)); }}
      {...middleOpens(how => openPage(how))}
      onDoubleClick={e => { if (!renaming && !pick.picking) ownTabOnDoubleClick(e, () => known(one => void openOwnTab({ kind: 'document', slug: `~${id}/${one.id}` }), false)); }}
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
          {page && <button className="row-act" data-tip={t('新建子页面')} aria-label={t('新建子页面')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={e => { e.stopPropagation(); const button = e.currentTarget; known(one => { if (button.isConnected) openNewMenu(button, pageNewEntries(id, { ...one, kids: doc.kids }), { ownerKey: `row:folder:~${id}/${one.id}`, placement: 'right-start' }); }); }}><Icon name="plus" /></button>}
          <button className="row-act" data-tip={legacy ? t('复制给 Agent 的话、复制路径…') : t('改名、删除等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
        </div>
      )}
    </div>
  );
}

import { useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { treeRow } from './rowGroup';
import { FileIcon, Icon, parentName } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { toast } from '../../components/Toast';
import { cls } from '../../lib/util';
import { openFileInfo, openReport } from '../../state/navigation';
import type { OpenIntent } from '../../state/tabs';
import { folderKey, foldersStore, loadEntries, loadLevel, loadLevelFresh } from '../../state/folders';
import { setExpandedKey, toggleExpandedKey } from '../../state/tree';
import * as api from '../../workspace/api';
import { copyFolderPath, openFolderPath, renameFolderEntry, revealFolderPath } from '../../workspace/commands';
import { learnFolderDocs } from '../../workspace/store';
import type { FolderEntryDoc } from '../../workspace/types';
import { RenameInput, renameOnF2, secondClick, startRename, useRenaming } from './RenameInput';
import { folderNewEntries, openNewMenu } from './newMenu';
import { folderRowMenu, pickEntries, splitName } from './SidebarFolder';
import { PickCell, usePick } from './usePick';
import { looseFileEntries, pickedMenu } from './batchMenus';
import { iconOfFile, previewOfName } from '../preview/kinds';
import { t } from '../../../../shared/i18n/index.mjs';
import './all-files.css';

/**
 * 本地文件夹那一栏的「全部文件」（A4，docs/folders.md「All files」，docs/workbench.md「Local folder columns」）：磁盘上真实的文件夹和文件，一层一层读
 * （GET folder/level?view=all，state/folders.ts loadEntries），文件夹在前、各按名字排，名字是真实的文件名（带扩展名，扩展名淡一点；Gallery 文档也带 .html）；
 * 空文件夹、点开头的文件夹（.github、.claude）照常列，版本库（.git）和依赖、构建的文件夹（node_modules……）灰着，点开照样读一层（每次展开都重新读一遍），它们变了侧栏不跟着变。
 * 一层多少项都列（0.5.2 文件树 ⑤ 起没有 5000 项的上限：超过 300 行的层分页读（GET folder/level），一栏只画看得见的几行，SidebarFolder.tsx ColumnRows）；
 * 一层读到 200,000 项还没读完时最后一行说「还有至少几项没有列出」。展开的文件夹和「文档」那边记在同一处（state/tree.ts，键 folderKey）。
 * 哪些行、什么顺序、谁灰着、读哪几层是这一栏的行模型说的（src/shared/tree-rows.mjs buildRows、shownLevels；state/treeModel.ts useColumnLevels），
 * 一栏照它画成扁平的一列（SidebarFolder.tsx ColumnRows）。这里是「全部文件」自己的两种行（文件夹、没登记的文件）：
 * - 登记过的文件、「文档」里列着还没登记的（「Files used」）是「文档」里那一行（SidebarFolder.tsx FolderDocRow：图标、菜单、改名、拖动都一样）；
 * - 没登记的文件点它时按路径打开（POST folder/locate，A3：登记它，打开它那一页；侧栏不列的那一页上面一行说为什么），Gallery 不认识又不是文本的、
 *   链接进信息页（features/report/FileInfo.tsx）；它的菜单只有复制路径、在文件夹中显示；
 * - 「文档」里也列的文件夹（listed）用那一行的菜单（新建、改名、移到回收站……：作用于整个文件夹，连同侧栏没列出的文件）、能拖；别的文件夹只有
 *   复制路径、在文件夹中显示。
 * 钩子：.row.entry-dir[data-path]、.row.entry-file[data-path]、.entry-dim（灰着的）、.entry-cut（没列全的那一行，SidebarFolder.tsx NoteRow）
 */
/** 文件夹那一行：点它展开或收起（读它那一层，模型说的：open）；「文档」里也列的（listed）用那边的菜单、能改名，别的只能复制路径、打开本地文件夹；dim：灰着（它自己或上面的文件夹） */
export function EntryDirRow({ id, folder, depth, open, dim }: { id: string; folder: api.EntryFolder; depth: number; open: boolean; dim: boolean }) {
  const key = folderKey(id, folder.path);
  const ownerKey = `row:entry:${key}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const listed = Boolean(folder.listed);
  const renaming = useRenaming(key, 'folder') && listed;
  // 多选（usePick.tsx）：这一行的 key 是 dir:<路径>，和「文档」里那一行的一样
  const rowRef = useRef<HTMLDivElement>(null);
  const pick = usePick(id, `dir:${folder.path}`, folder.path);
  // 菜单的分组照「文档」里那一行的（用户 2026-12-17，SidebarFolder.tsx folderRowMenu）：复制路径、打开本地文件夹 / 选择多个（多选里的选择、全选）……
  const entries = (): MenuEntry[] => {
    const picks = pickEntries(rowRef.current);
    return pickedMenu(rowRef.current) ?? (listed
      ? folderRowMenu(id, { dir: folder.path }, { path: folder.path, name: folder.name, renameKey: key, pick: picks })
      : [
        { icon: 'fileCode', label: t('复制路径'), tip: t('这个文件夹在电脑上的位置'), onSelect: () => copyFolderPath(id, folder.path) },
        { icon: 'folder', label: t('打开本地文件夹'), onSelect: () => void openFolderPath(id, folder.path) },
        ...(picks.length ? [{ kind: 'sep' } as MenuEntry, ...picks] : []),
      ]);
  };
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('input, .row-rename')) return;
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const toggle = () => toggleExpandedKey(key);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!renaming && pick.key(e)) return;
    if (e.target !== e.currentTarget || renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    if (listed && !pick.picking && renameOnF2(e, () => startRename(key, 'folder'))) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setExpandedKey(key, e.key === 'ArrowRight'); }
  };
  const iconInside = <span className="pg-icon"><FileIcon icon={folder.icon} fallback="folderClosed" file={{ name: folder.name, folder: true, open, parent: parentName(folder.path) }} /></span>;
  return (
    <div
      ref={rowRef}
      className={cls('row has-kids folder-dir entry-dir', dim && 'entry-dim', menuOpen && 'menu-open', renaming && 'renaming', pick.className)}
      {...treeRow(folder.name, 'toggle', depth)}
      {...pick.attrs}
      aria-expanded={open}
      style={{ '--depth': depth } as CSSProperties}
      data-id={key}
      data-scope={listed ? 'folder' : 'entry'}
      data-depth={depth}
      data-folder={id}
      data-path={folder.path}
      data-dim={folder.dim}
      data-tip={dim && folder.dim ? (folder.dim === 'vcs' ? t('版本库自己的文件夹：点开读一层，里面的文件只能看，变了这里不跟着变') : t('依赖或构建的文件夹：点开读一层，变了这里不跟着变')) : undefined}
      data-tip-delay={dim && folder.dim ? 1000 : undefined}
      onClick={e => { if (renaming || pick.click(e)) return; if (!secondClick(e)) toggle(); }}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
    >
      <button className="row-chevron" tabIndex={-1} aria-expanded={open} aria-label={open ? t('折叠') : t('展开')} onClick={e => { e.stopPropagation(); toggle(); }}>
        <Icon name="chevron" />
      </button>
      {pick.picking ? <PickCell picked={pick.picked} covered={pick.covered}>{iconInside}</PickCell> : <span className="row-icon">{iconInside}</span>}
      {renaming
        ? <RenameInput title={folder.name} label={t('文件夹的名字')} onSave={value => void renameFolderEntry(id, { dir: folder.path }, value, folder.name)} />
        : <div className="row-title" data-tip-cut="">{folder.name}</div>}
      {!renaming && (
        <div className="row-actions">
          {listed && <button className="row-act" data-tip={t('在这个文件夹里新建文档')} aria-label={t('在这个文件夹里新建文档')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={e => { e.stopPropagation(); openNewMenu(e.currentTarget, folderNewEntries(id, folder.path), { ownerKey, placement: 'right-start' }); }}><Icon name="plus" /></button>}
          <button className="row-act" data-tip={listed ? t('改名、删除等…') : t('复制路径等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
        </div>
      )}
    </div>
  );
}

/**
 * 按路径打开「全部文件」里没登记的一个文件（A3 的 folder/locate）：登记了就打开它那一页（侧栏的那一层再读一次，这一行换成「文档」那样的一行；
 * 「文档」里列着的文件夹自己添加的格式的文件也是这样，那一层读着的话也再读一次：docs/folders.md「A folder's own formats」）；
 * Gallery 不认识又不是文本的、链接进信息页；别的原因（旧版工作区里的、旧版文档的一部分）说一句。
 * intent：在哪个标签里打开（state/tabs.ts，默认当前标签；快速打开 Mod+Enter 用 new，features/search/SearchModal.tsx）
 */
export async function openEntryFile(id: string, file: { path: string; link?: boolean; format?: string }, intent: OpenIntent = 'replace') {
  // 名字说它是预览类的（图片、PDF、音频、视频，媒体查看 P3）：直接开它的标签，文件视图自己读 facts（features/preview/FileView.tsx），不先问、不走 locate
  if (!file.format && previewOfName(file.path.slice(file.path.lastIndexOf('/') + 1))) { void openFileInfo(id, file.path, { intent }); return; }
  if (file.link) { void openFileInfo(id, file.path, { intent }); return; }
  try {
    // 名字说不出格式的（图片、压缩包、没有扩展名的……）：先问它是不是文本（folder/entry 的 text），不是就直接进信息页，不白问一次 locate（它答 415）
    if (!file.format) {
      const facts = await api.folderEntry(id, file.path);
      if (!facts.text && !facts.doc) { void openFileInfo(id, file.path, { intent }); return; }
    }
    const doc = await api.folderLocate(id, file.path);
    learnFolderDocs(id, null, [doc]);
    void openReport(`~${id}/${doc.id}`, { reveal: false, intent });
    const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
    void loadEntries(id, dir, true);
    if (foldersStore.get().levels[id]?.[dir]) void loadLevel(id, dir, true);
  } catch (error) {
    const reason = (error as { reason?: string }).reason;
    if (reason === 'unknown' || reason === 'link' || reason === 'passed') { void openFileInfo(id, file.path, { intent }); return; }
    toast((error as Error).message, { tone: 'error', duration: 6000 });
  }
}

/**
 * 还没有文件 id 的一篇（0.5.4，docs/folders.md「A level from its names」「Files used」）按路径登记（folder/locate），侧栏的那一层跟着再读一次（「全部文件」里读过的也是）。
 * read：等那一层读到了（那一行已经是有 id 的）再答。登记不了时说一句，答 null
 */
export async function registerNamed(id: string, rel: string, read: boolean): Promise<FolderEntryDoc | null> {
  try {
    const doc = await api.folderLocate(id, rel);
    learnFolderDocs(id, null, [doc]);
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const again = Promise.all([
      foldersStore.get().levels[id]?.[dir] ? loadLevelFresh(id, dir) : null,
      foldersStore.get().entries[id]?.[dir] ? loadEntries(id, dir, true) : null,
    ]);
    if (read) await again;
    return doc;
  } catch (error) {
    toast((error as Error).message, { tone: 'error', duration: 6000 });
    return null;
  }
}

/** 没登记的文件那一行：图标是它的名字说的格式的，图片、PDF、音视频是它那一种的（features/preview/kinds.ts iconOfFile；说不出的是一页纸，链接是链接），名字带扩展名；点它按路径打开（openEntryFile） */
export function EntryFileRow({ id, file, depth, current, dim }: { id: string; file: api.EntryFile; depth: number; current: string | null; dim: boolean }) {
  const slug = `~${id}/${file.path}`;
  // 打开着的是它的信息页（currentEntry：信息页的键就是 ~<文件夹 id>/<相对路径>）
  const here = current === slug;
  const ownerKey = `row:entry:${slug}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const rowRef = useRef<HTMLDivElement>(null);
  const [stem, extension] = splitName(file.name);
  // 多选（usePick.tsx）：这一行的 key 是 file:<路径>
  const pick = usePick(id, `file:${file.path}`, file.path);
  // 分组照「文档」里那一行的（用户 2026-12-17）：复制路径、在文件夹中显示 / 选择多个（多选里的选择、全选）、移动到… / 移到回收站
  const entries = (): MenuEntry[] => pickedMenu(rowRef.current) ?? [
    { icon: 'fileCode', label: t('复制路径'), tip: t('这个文件在电脑上的位置，可以直接告诉 Agent'), onSelect: () => copyFolderPath(id, file.path) },
    { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(id, file.path) },
    { kind: 'sep' },
    ...pickEntries(rowRef.current),
    // 没登记的文件也能移动、移到回收站（loose-files；batch-ui 的计划 D15）：灰着的文件夹里的、链接不能
    ...looseFileEntries(id, file.path, dim ? t('在版本库、依赖或构建的文件夹里：不能移动或删除') : file.link ? t('这是一个链接（快捷方式）：不能移动或删除') : undefined),
  ];
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, entries(), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    openMenu(e.currentTarget, entries(), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const open = () => void openEntryFile(id, file);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (pick.key(e)) return;
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  };
  const iconInside = <span className="pg-icon">{file.link ? <Icon name="link" /> : <FileIcon fallback={iconOfFile(file.name, file.format)} file={{ name: file.name, parent: parentName(file.path) }} />}</span>;
  return (
    <div
      ref={rowRef}
      className={cls('row entry-file', here && 'selected', dim && 'entry-dim', menuOpen && 'menu-open', pick.className)}
      {...treeRow(file.name, 'open', depth)}
      {...pick.attrs}
      aria-current={here ? 'page' : undefined}
      style={{ '--depth': depth } as CSSProperties}
      data-id={slug}
      data-scope="entry"
      data-depth={depth}
      data-folder={id}
      data-path={file.path}
      data-link={file.link ? '' : undefined}
      onClick={e => { if (pick.click(e)) return; if (!secondClick(e)) open(); }}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
    >
      {pick.picking ? <PickCell picked={pick.picked} covered={pick.covered}>{iconInside}</PickCell> : <span className="row-icon">{iconInside}</span>}
      <div className="row-title" data-tip-cut="">{stem}{extension && <span className="row-ext">{extension}</span>}</div>
      <div className="row-actions">
        <button className="row-act" data-tip={t('复制路径等…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
      </div>
    </div>
  );
}

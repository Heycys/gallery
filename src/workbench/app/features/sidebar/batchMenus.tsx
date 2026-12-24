import type { MenuEntry } from '../../components/Menu';
import { pickAll, pickedKinds, pickingIn, selectionStore, stopPicking, type PickKind } from '../../state/selection';
import { warmBin } from '../../state/folders';
import { copyPickedPaths, onePick, pickedSet, trashPicks } from '../../workspace/batch';
import { closePopover } from '../../components/Popover';
import { MovePicker, openMovePicker } from './MovePicker';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 侧栏的批量菜单（docs/workbench.md「Moving several」，批量文件计划 3.7）：在多选里、一行选中的行上右键或点「···」，菜单是整批的，不是这一行的：
 * 「移动到…」「移到回收站」（右边灰字是项数）/「复制路径」（每项的完整路径，一行一个）/「全选」「取消选择」（退出多选，同 Esc）。
 * 选中的一项都不能移动、删除时（版本库、依赖或构建的文件夹、链接、旧版文档：shared/selection.mjs blockedOf）前两项灰着，悬停说为什么。
 * 这一行没选中（或不在多选里）时答 null：那一行照旧是它自己的菜单（第一项「选择」「全选」，batch-select 的 pickEntries）
 */
export function pickedMenu(row: HTMLElement | null): MenuEntry[] | null {
  const pick = row?.dataset.pick;
  const column = row?.closest<HTMLElement>('.section[data-folder]')?.dataset.folder;
  if (!row || !pick || !column) return null;
  const state = selectionStore.get();
  if (!pickingIn(column, state) || !state.set.has(pick)) return null;
  const set = pickedSet();
  if (!set) return null;
  const count = set.picks.length;
  const none = pickedKinds(state).blocked.length >= count;
  const why = none ? t('选中的都不能移动或删除：版本库、依赖或构建的文件夹里的，链接，旧版 Gallery 文档') : undefined;
  return [
    { icon: 'moveTo', label: t('移动到…'), kbd: t('{0} 项', count), tip: why ?? t('移到这一栏或别的文件夹里的一个文件夹'), disabled: none, onSelect: () => openMovePicker(set, row) },
    { icon: 'trash', label: t('移到回收站'), kbd: t('{0} 项', count), tip: why ?? t('先确认一次，可以撤销'), danger: true, disabled: none, onSelect: () => void trashPicks(set) },
    { kind: 'sep' },
    { icon: 'fileCode', label: t('复制路径'), tip: t('每一项在电脑上的完整路径，一行一个，可以直接交给 Agent'), onSelect: () => copyPickedPaths(set) },
    { kind: 'sep' },
    { icon: 'tTodo', label: t('全选'), tip: t('这一栏里看得见的都选上（收着的文件夹里的不算）'), onSelect: () => pickAll(column) },
    { icon: 'close', label: t('取消选择'), kbd: 'Esc', onSelect: () => stopPicking() },
  ];
}

/** 一栏里一行（文件夹 column 里路径 path 的那一行；收藏那一节的同一篇不在这里时是侧栏）：「移动到…」的卡片从它旁边出来 */
const rowAt = (column: string, path: string) => document.querySelector<HTMLElement>(`.section[data-folder="${CSS.escape(column)}"] .row[data-path="${CSS.escape(path)}"]`)
  ?? document.querySelector<HTMLElement>('#sidebar') ?? document.body;

/**
 * 单项菜单里的「移动到…」（计划 D15：文档、列出的文件夹、没登记的文件都有；走同一条批量路由，项数为 1）：选好以后照批量移动，
 * 链接照单项问，同一栏的能撤销。单项拖动照旧（commands.ts moveFolderEntry）
 */
/** kids：一页的同名文件夹（子页面，S3）：卡片里它自己的子页面文件夹灰着。doc：文档的文件 id，还没有的不给（按路径移动，服务器先登记它） */
export function moveToEntry(column: string, kind: PickKind, path: string, doc?: string, kids?: string): MenuEntry {
  if (kind === 'doc') return {
    icon: 'moveTo', label: t('移动到文件夹'), submenuClass: 'controlled move-picker',
    submenu: back => <MovePicker set={onePick(column, kind, path, doc, kids)} close={closePopover} back={back} />,
  };
  return { icon: 'moveTo', label: t('移动到…'), tip: t('移到这一栏或别的文件夹里的一个文件夹'), onSelect: () => openMovePicker(onePick(column, kind, path, doc, kids), rowAt(column, path)) };
}

/**
 * 「全部文件」里没登记的文件那一行（loose-files 起能移动、删除，计划 D15：「明确显示哪些操作可用」）：「移动到…」（只在同一栏里）、「移到回收站」（不确认，
 * 和单项删除一样：进系统回收站，提示条上能撤销）。blocked：不能动它的原因（灰着的文件夹里的、链接），两项都灰着、悬停说为什么
 */
export function looseFileEntries(column: string, path: string, blocked?: string): MenuEntry[] {
  if (!blocked) warmBin(column); // 系统回收站的 PowerShell 先起来（tree-place）
  return [
    { ...moveToEntry(column, 'file', path), ...(blocked ? { disabled: true, tip: blocked } : { tip: t('移到这一栏里的一个文件夹；没登记的文件不能移到别的文件夹') }) },
    { kind: 'sep' },
    { icon: 'trash', label: t('移到回收站'), tip: blocked ?? t('按回收区设置移走，可以撤销'), danger: true, disabled: Boolean(blocked), onSelect: () => void trashPicks(onePick(column, 'file', path), { confirm: false }) },
  ];
}

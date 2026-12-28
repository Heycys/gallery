import { useEffect, useState } from 'react';
import { MenuList, type MenuEntry } from '../../components/Menu';
import { folderGaps } from '../../workspace/api';
import { copyFolderPath, revealFolderPath } from '../../workspace/commands';
import type { FolderGapReason, GapKind, UnreadFolder } from '../../workspace/types';
import { nameOf, parentOf } from '../../../../shared/tree-rows.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/** 读不出来的为什么（没有权限的那一种，点开的那一句已经说了） */
const WHY: Partial<Record<FolderGapReason, () => string>> = {
  changed: () => t('读的时候不在了'),
  offline: () => t('磁盘没有连上'),
  io: () => t('读的时候出错'),
};

/**
 * 没读到的文件夹是哪些（0.5.5，用户 2026-12-27；docs/folders.md「What a read did not reach」）：侧栏的那一句（SidebarFolder.tsx FolderGap）点开的
 * 小卡片，「添加文件夹」卡片里那一句下面展开的也是它。一个文件夹一行：名字，下面灰字是它在哪个文件夹里（在根上的写根的名字 place），右边说为什么
 * （读不出来的才有）；停在行上看完整的相对路径。点一行在文件夹中显示，行尾 ··· 里还有复制路径。很多时在框里滚动，服务器最多给 200 个
 * （folder-scan.mjs GAPS_LISTED），没给的说还有几项。钩子：.unread-list
 */
export function UnreadList({ gaps, count, place, onShow, onCopy, onDone }: {
  gaps: UnreadFolder[]; count: number; place: string; onShow: (path: string) => void; onCopy: (path: string) => void; onDone: () => void;
}) {
  const rows = gaps.map<MenuEntry>(({ path, reason }) => ({
    key: path,
    icon: 'folderClosed',
    label: nameOf(path),
    detail: parentOf(path) || place,
    kbd: WHY[reason]?.(),
    tip: path,
    onSelect: () => onShow(path),
    more: true,
    submenu: () => <MenuList onDone={onDone} entries={[
      { icon: 'fileCode', label: t('复制路径'), tip: t('这个文件夹在电脑上的位置'), onSelect: () => onCopy(path) },
      { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => onShow(path) },
    ]} />,
  }));
  const rest = count - gaps.length;
  return <MenuList entries={rest > 0 ? [...rows, { kind: 'empty', label: t('还有 {0} 项没有列出', rest.toLocaleString()) }] : rows} onDone={onDone} scrolled={rows.length} />;
}

/** 侧栏那一句的卡片：先画那一层带来的几个（folder/tree 的 coverage，最浅的 20 个），不全时再问服务器要这一种的 */
export function ColumnUnread({ id, kind, known, count, place, onDone }: { id: string; kind: GapKind; known: UnreadFolder[]; count: number; place: string; onDone: () => void }) {
  const [listed, setListed] = useState({ gaps: known, count });
  useEffect(() => {
    if (known.length >= count) return;
    let live = true;
    folderGaps(id).then(({ unread }) => { const now = unread[kind]; if (live && now) setListed(now); }, () => {});
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <UnreadList {...listed} place={place} onDone={onDone} onShow={path => revealFolderPath(id, path)} onCopy={path => copyFolderPath(id, path)} />;
}

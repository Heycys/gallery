import { useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { rowGroup } from './rowGroup';
import { FileIcon, Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { cls } from '../../lib/util';
import { grantSlug, openGrant, openOwnTab } from '../../state/navigation';
import { clickIntent, middleOpens, ownTabOnDoubleClick } from '../../state/tabOpen';
import type { OpenIntent } from '../../state/tabs';
import type { PreviewGrant } from '../../workspace/api';
import { addLooseFolder, copyLoosePath, forgetGrantFile, revealGrant } from '../../workspace/commands';
import { t } from '../../../../shared/i18n/index.mjs';
import { openWithSystem } from '../preview/actions';
import { iconOfFile } from '../preview/kinds';
import { openElsewhereEntries } from './openMenus';
import { secondClick } from './RenameInput';
import { splitName } from './SidebarFolder';

/**
 * 侧栏「单独打开的文件」里单独查看的那几个（预览授权，媒体查看 P7，docs/folders.md「A file looked at by itself」）：不在任何添加的文件夹里、
 * 按路径打开的图片、PDF、音视频（gallery open、桌面版的「打开文件…」、拖到窗口上的），和单独打开的文档合在一起排（SidebarLoose.tsx：找不到的在最后，超过 10 行折叠），先打开的在前。
 * 一行：种类的图标、文件名（扩展名淡一点）、悬停说完整路径；点开是它的文件视图；行菜单：在右侧打开，桌面版再有在新窗口中打开（openMenus.ts）/ 复制路径、在文件夹中显示、用默认程序打开 /
 * 添加所在的文件夹（它就成了那个文件夹里的一个文件）、从侧边栏移除（只是不再列它、不再能从 Gallery 读它，文件不动）。不在这里改名、移动、删除
 */
function grantMenu(grant: PreviewGrant): MenuEntry[] {
  const elsewhere = openElsewhereEntries({ kind: 'file', slug: grantSlug(grant.id) });
  return [
    ...elsewhere,
    ...(elsewhere.length ? [{ kind: 'sep' } satisfies MenuEntry] : []),
    { icon: 'fileCode', label: t('复制路径'), tip: grant.file, onSelect: () => copyLoosePath(grant.file) },
    ...(grant.there ? [
      { icon: 'folder', label: t('在文件夹中显示'), onSelect: () => void revealGrant(grant.id) },
      { icon: 'external', label: t('用默认程序打开'), tip: t('用系统给这种文件设的程序打开'), onSelect: () => void openWithSystem(grant.id, grant.name) },
    ] satisfies MenuEntry[] : []),
    { kind: 'sep' },
    { icon: 'folderInput', label: t('添加所在的文件夹'), tip: grant.root, onSelect: () => void addLooseFolder(grant.root) },
    { icon: 'minus', label: t('从侧边栏移除'), tip: t('只是不在这里显示，文件不动；再打开这个文件又会出现'), onSelect: () => void forgetGrantFile(grant.id) },
  ];
}

export function PreviewGrantRow({ grant, current }: { grant: PreviewGrant; current: string | null }) {
  const slug = grantSlug(grant.id);
  const [stem, extension] = splitName(grant.name);
  const here = current === slug;
  const rowRef = useRef<HTMLDivElement>(null);
  const ownerKey = `row:preview:${grant.id}`;
  const menuOpen = usePopoverOwner(ownerKey);
  const open = (intent: OpenIntent = 'replace') => void openGrant(grant.id, { intent });
  const onMore = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); openMenu(e.currentTarget, grantMenu(grant), { placement: 'right-start', ownerKey }); };
  const onContextMenu = (e: MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    openMenu(e.currentTarget, grantMenu(grant), { ownerKey, point: { x: e.clientX, y: e.clientY } });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  };
  return (
    <div className="node">
      <div
        ref={rowRef}
        className={cls('row folder-doc preview-grant', here && 'selected', !grant.there && 'entry-dim', menuOpen && 'menu-open')}
        {...rowGroup(grant.name)}
        aria-current={here ? 'page' : undefined}
        style={{ '--depth': 0 } as CSSProperties}
        data-id={slug}
        data-scope="preview"
        data-depth={0}
        data-path={grant.file}
        onClick={e => { if (!secondClick(e)) open(clickIntent(e)); }}
        {...middleOpens(how => open(how))}
        onDoubleClick={e => ownTabOnDoubleClick(e, () => void openOwnTab({ kind: 'file', slug }))}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
      >
        <span className="row-icon" aria-hidden="true"><span className="pg-icon">{grant.there ? <FileIcon fallback={iconOfFile(grant.name)} file={{ name: grant.name }} /> : <Icon name="fileMissing" />}</span></span>
        <div className="row-title" data-tip={grant.file}>{stem}{extension && <span className="row-ext">{extension}</span>}</div>
        <div className="row-actions">
          <button className="row-act" data-tip={t('复制路径、从侧边栏移除…')} aria-label={t('更多操作')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMore}><Icon name="more" /></button>
        </div>
      </div>
    </div>
  );
}

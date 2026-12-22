import { type KeyboardEvent } from 'react';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { createStore, useStore } from '../../lib/store';
import { grantSlug } from '../../state/navigation';
import type { PreviewGrant } from '../../workspace/api';
import { setTempFiles } from '../../workspace/commands';
import { workspaceStore, type WorkspaceState } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';
import { bareFolderId } from '../../../../shared/project-id.mjs';
import { NestedMenu } from './collectionMenus';
import { TEMP_DEFAULT, TEMP_LIMITS, foldLoose, orderLoose, type LooseItem } from './looseFold';
import { LooseRows } from './SidebarFolder';
import { PreviewGrantRow } from './SidebarPreviews';

/**
 * 侧栏「临时文件」那一节里的行（0.5.2，排查记录 3.2、3.3，03 §1；docs/workbench.md「The sidebar」）：用户打开过的单独打开的文档（SidebarFolder.tsx LooseRows）
 * 和单独查看的图片、PDF、音视频（SidebarPreviews.tsx，预览授权）合在一起，照服务器记的最近打开的顺序排（最近的在前，最多上限个：outline 的 folders.recent，
 * src/shared/recent-files.mjs）；同名的各是各的一行。找不到的收在末尾一行「N 个找不到的文件」后面，点开才列出来（灰着），再点「收起」回去；正在看的那一个
 * 找不到时照样列出来。排法是 looseFold.ts 的纯函数。「点开了找不到的」只记在这个页面里（不存，刷新以后又收着）
 */
type Row = LooseItem & { readonly grant?: PreviewGrant };

/** 点开了「N 个找不到的文件」（这一节收起来再展开，行从界面上卸下来也记着） */
const unfolded = createStore({ all: false });

/** 「临时文件」里的行，最近打开的在前（还没读到的、不在最近列表里的不列） */
export function tempRows(ws: Pick<WorkspaceState, 'loose' | 'folders' | 'previews' | 'recent'>): Row[] {
  return orderLoose<Row>([
    ...(ws.loose ?? []).filter(id => ws.folders[id]?.loose).map(id => ({ key: id, slug: `~${id}/${bareFolderId(id)}`, there: ws.folders[id].there !== false })),
    ...(ws.previews ?? []).map(grant => ({ key: grant.id, slug: grantSlug(grant.id, ws as WorkspaceState), there: grant.there, grant })),
  ], ws.recent?.ids ?? []);
}

export function LooseFiles({ current }: { current: string | null }) {
  const loose = useStore(workspaceStore, s => s.loose);
  const folders = useStore(workspaceStore, s => s.folders);
  const previews = useStore(workspaceStore, s => s.previews);
  const recent = useStore(workspaceStore, s => s.recent);
  const all = useStore(unfolded, s => s.all);
  const { rows, hidden, missing } = foldLoose(tempRows({ loose, folders, previews, recent }), current, all);
  return (
    <>
      {rows.map(row => (row.grant ? <PreviewGrantRow key={row.key} grant={row.grant} current={current} /> : <LooseRows key={row.key} ids={[row.key]} current={current} faded={!row.there} />))}
      {hidden > 0 && <FoldRow more={hidden} />}
      {all && missing > 0 && hidden === 0 && <FoldRow more={0} />}
    </>
  );
}

/** 「N 个找不到的文件」（more > 0，点开把它们列出来）或「收起」（more 是 0，再收回去）：一行，和别的行一样高，没有行尾的按钮 */
function FoldRow({ more }: { more: number }) {
  const label = more > 0 ? t('{0} 个找不到的文件', more) : t('收起@loose');
  const toggle = () => unfolded.set({ all: more > 0 });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  };
  return (
    <div className="node">
      <div className="row loose-fold" role="button" tabIndex={0} aria-expanded={more === 0} data-scope="loose-fold" data-more={more} data-tip={more > 0 ? t('文件被删了或移走了：点开看看是哪几个') : undefined} onClick={toggle} onKeyDown={onKeyDown}>
        <span className="row-icon" aria-hidden="true"><span className="pg-icon"><Icon name={more > 0 ? 'chevronDown' : 'chevronUp'} /></span></span>
        <div className="row-title">{label}</div>
      </div>
    </div>
  );
}

/**
 * 「临时文件」栏标题的右键菜单（排查记录 3.3 的表）：隐藏临时文件（整栏连同标题藏起来，记录和上限都留着；侧栏空白处右键「显示临时文件」再显示：blankMenu.tsx）、
 * 设置上限数量（右边灰字是现在的上限，子菜单里挑一个，勾着的是现在的；调小时只留最近打开的那几个）。两样都不忘掉文件的登记、历史和批注
 */
export function tempSectionEntries(): MenuEntry[] {
  const limit = workspaceStore.get().recent?.limit ?? TEMP_DEFAULT;
  return [
    { icon: 'eyeOff', label: t('隐藏临时文件'), tip: t('整栏连同标题藏起来，记录和上限都留着；在侧栏空白处右键可以再显示'), onSelect: () => void setTempFiles({ hidden: true }) },
    {
      icon: 'listRows', label: t('设置上限数量'), kbd: String(limit), tip: t('最多列几个最近打开的文件；调小时只留最近打开的'),
      submenu: () => <NestedMenu entries={TEMP_LIMITS.map((count): MenuEntry => ({ key: String(count), label: t('{0} 个@limit', count), check: count === limit, onSelect: () => void setTempFiles({ limit: count }) }))} />,
    },
  ];
}

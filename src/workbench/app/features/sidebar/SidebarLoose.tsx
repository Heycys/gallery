import { type KeyboardEvent } from 'react';
import { Icon } from '../../components/Icon';
import { createStore, useStore } from '../../lib/store';
import { grantSlug } from '../../state/navigation';
import type { PreviewGrant } from '../../workspace/api';
import { workspaceStore } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';
import { bareFolderId } from '../../../../shared/project-id.mjs';
import { LOOSE_SHOWN, foldLoose, orderLoose, type LooseItem } from './looseFold';
import { LooseRows } from './SidebarFolder';
import { PreviewGrantRow } from './SidebarPreviews';

/**
 * 侧栏「单独打开的文件」那一节里的行（loose-fold，docs/workbench.md「The sidebar」）：单独打开的文档（SidebarFolder.tsx LooseRows）和单独查看的图片、
 * PDF、音视频（SidebarPreviews.tsx，预览授权）合在一起排：找得到的在前、找不到的在最后；超过 LOOSE_SHOWN 行时折叠，只显示前 LOOSE_SHOWN 行和正在看的那一行，
 * 末尾一行「另外 N 个」，点开是全部（再点「收起」回去）。排法和折叠是 looseFold.ts 的纯函数。
 * 「点开了全部」只记在这个页面里（不存，不跟着刷新）：单独打开的文件本来就是临时的，刷新以后回到折叠的样子
 */
type Row = LooseItem & { readonly key: string; readonly grant?: PreviewGrant };

/** 点开了全部（折叠这一节收起来再展开，行从界面上卸下来也记着） */
const unfolded = createStore({ all: false });

export function LooseFiles({ current }: { current: string | null }) {
  const loose = useStore(workspaceStore, s => s.loose);
  const folders = useStore(workspaceStore, s => s.folders);
  const previews = useStore(workspaceStore, s => s.previews);
  const all = useStore(unfolded, s => s.all);
  const items: Row[] = orderLoose<Row>([
    ...(loose ?? []).filter(id => folders[id]?.loose).map(id => ({ key: id, slug: `~${id}/${bareFolderId(id)}`, there: folders[id].there !== false })),
    ...(previews ?? []).map(grant => ({ key: grant.id, slug: grantSlug(grant.id), there: grant.there, grant })),
  ]);
  const { rows, hidden } = foldLoose(items, current, all);
  return (
    <>
      {rows.map(row => (row.grant ? <PreviewGrantRow key={row.key} grant={row.grant} current={current} /> : <LooseRows key={row.key} ids={[row.key]} current={current} />))}
      {hidden > 0 && <FoldRow more={hidden} />}
      {all && items.length > LOOSE_SHOWN && <FoldRow more={0} />}
    </>
  );
}

/** 「另外 N 个」（more > 0，点开全部）或「收起」（more 是 0，回到折叠的样子）：一行，和别的行一样高，没有行尾的按钮 */
function FoldRow({ more }: { more: number }) {
  const label = more > 0 ? t('另外 {0} 个', more) : t('收起@loose');
  const toggle = () => unfolded.set({ all: more > 0 });
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  };
  return (
    <div className="node">
      <div className="row loose-fold" role="button" tabIndex={0} aria-expanded={more === 0} data-scope="loose-fold" data-more={more} onClick={toggle} onKeyDown={onKeyDown}>
        <span className="row-icon" aria-hidden="true"><span className="pg-icon"><Icon name={more > 0 ? 'chevronDown' : 'chevronUp'} /></span></span>
        <div className="row-title">{label}</div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { Icon, PageIcon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { openPopover } from '../../components/Popover';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import * as api from '../../workspace/api';
import { movePicks, type BatchSet } from '../../workspace/batch';
import { columnShown, workspaceStore } from '../../workspace/store';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 「移动到…」（docs/workbench.md「Moving several」，批量文件计划 3.7）：Gallery 自己的弹出卡片，样子照菜单卡片（menu-wide，320px）。
 * 上面一个筛选框，下面先是这一栏（栏名一行，点它是移到最外层，下面是它列出的文件夹，按层缩进：GET folder/dirs），再是「其他文件夹」：别的栏只列栏名，
 * 点行首的箭头（或 →）才读它的文件夹；筛选时每一栏都按名字筛（服务器筛，最多 200 个，多了最后一行说还有几个）。
 * 灰着、点不了的（悬停说为什么）：选中的文件夹自己和它下面的（不能移到它自己里面），选中的都已经在的那个文件夹，没登记的文件去别的栏（只能在同一栏里移动）。
 * ↑ ↓ 在能选的行之间走，回车或单击就是选定（关上卡片，交给 workspace/batch.ts movePicks）；Esc 关上，什么都不动。附件的 assets/ 不列（和侧栏一样）。
 * 和一页配上的同名文件夹（子页面，S3，服务器答的 pages）照样能选，那一行是那一页的图标和名字（Markdown 的扩展名淡一点，和侧栏一样），悬停说移进去就成为它的子页面
 */
export function openMovePicker(set: BatchSet, anchor: HTMLElement, ownerKey?: string) {
  openPopover({ anchor, ownerKey, placement: 'right-start', className: 'menu-wide controlled move-picker', content: close => <MovePicker set={set} close={close} /> });
}

/** 一栏读到的文件夹（按筛选的字读的） */
type Listed = { dirs: string[]; cut: number; pages: Record<string, api.FolderDirPage> } | 'loading' | { error: string };
/** 卡片里的一行：一栏（column：它的最外层）或一个文件夹；off：灰着的原因；page：这个文件夹是那一页的子页面文件夹 */
interface Row { key: string; column: string; dir: string; label: string; kind: 'column' | 'dir'; depth: number; off?: string; hint?: string; open?: boolean; tip?: string; page?: api.FolderDirPage }
/** 一页的格式的图标（和侧栏那一行没有自己的图标时一样：SidebarFolder.tsx FORMAT_ICONS） */
const PAGE_ICONS: Record<string, IconName> = { 'gallery-html': 'page', markdown: 'fileText' };
/** 一页的名字和扩展名（Gallery 文档不写扩展名，和侧栏一样） */
const pageLabel = (page: api.FolderDirPage) => {
  const dot = page.name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [page.name.slice(0, dot), page.name.slice(dot)] : [page.name, ''];
  return page.format === 'gallery-html' ? [stem, ''] : [stem, ext];
};

const nameOf = (relative: string) => relative.slice(relative.lastIndexOf('/') + 1);
const parentOf = (relative: string) => (relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '');
// 附件的 assets/（侧栏不列它，SidebarFolder.tsx attachmentsDir）：里面的也不列
const attachments = (relative: string) => relative.split('/').some(part => part.toLowerCase() === 'assets');

export function MovePicker({ set, close, back }: { set: BatchSet; close: () => void; back?: () => void }) {
  const ws = useStore(workspaceStore);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([set.column]));
  const [lists, setLists] = useState<Record<string, Listed>>({});
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!back) input.current?.focus(); }, []);
  // 打字停一下再筛（每一栏问一次服务器）
  useEffect(() => { const timer = window.setTimeout(() => setQuery(q.trim()), 150); return () => window.clearTimeout(timer); }, [q]);

  // 能移去的栏：本地文件夹、侧栏显示着、找得到、根没换成别的；这一栏在最前面
  const columns = useMemo(() => {
    const ids = ws.meta.groups.filter(group => group.folder && columnShown(group, ws)).map(group => group.folder!)
      .filter(id => !isPreviewGrantId(id) && ws.folders[id]?.there && !ws.folders[id]?.replaced && !ws.folders[id]?.loose);
    return [set.column, ...ids.filter(id => id !== set.column)];
  }, [ws, set.column]);

  // 读：这一栏和展开着的几栏；筛选时每一栏都读（按筛选的字）。读过的按「筛选的字 + 栏」记着，不重复问
  const wanted = query ? columns : columns.filter(id => open.has(id));
  const keyOf = (id: string) => `${query}\u0000${id}`;
  const listOf = (id: string): Listed | undefined => lists[keyOf(id)];
  useEffect(() => {
    for (const id of wanted) {
      const key = keyOf(id);
      if (lists[key] !== undefined) continue;
      setLists(now => ({ ...now, [key]: 'loading' }));
      void api.folderDirs(id, query).then(
        answer => setLists(now => ({ ...now, [key]: { dirs: answer.dirs.filter(dir => !attachments(dir)), cut: answer.cut, pages: answer.pages ?? {} } })),
        (error: Error) => setLists(now => ({ ...now, [key]: { error: error.message || t('读不出来') } })),
      );
    }
  }, [query, wanted.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps

  // 灰着的原因
  const chosenDirs = set.picks.filter(pick => pick.kind === 'dir').map(pick => pick.path);
  // 选上的页面的同名文件夹（S3）：移进它自己的子页面里不行（服务器 409 inside）
  const chosenKids = set.picks.flatMap(pick => (pick.kids ? [pick.kids] : []));
  const parents = new Set(set.picks.map(pick => parentOf(pick.path)));
  const files = set.picks.filter(pick => pick.kind === 'file').length;
  const offIn = (column: string, dir: string): string | undefined => {
    if (column === set.column) {
      if (chosenDirs.some(each => dir === each || dir.startsWith(`${each}/`))) return t('不能移到它自己里面');
      if (chosenKids.some(each => dir === each || dir.startsWith(`${each}/`))) return t('页面不能放进它自己的子页面里');
      if (parents.size === 1 && parents.has(dir)) return set.picks.length > 1 ? t('它们已经在这里了') : t('已经在这里了');
      return undefined;
    }
    if (files && files === set.picks.length) return t('没登记的文件只能在同一栏里移动');
    return undefined;
  };
  const besideTip = files && files < set.picks.length ? t('其中 {0} 个其他文件只能在同一栏里移动，不会移过去', files) : undefined;

  const rows = useMemo((): Row[] => {
    const out: Row[] = [];
    for (const id of columns) {
      const name = ws.folders[id]?.name ?? '';
      const here = id === set.column;
      const listed = listOf(id);
      const tip = here ? undefined : besideTip;
      if (query) {
        // 筛选：每一栏里名字对得上的文件夹，后面灰字是它在哪；栏名对得上的那一栏自己也列出来
        if (name.toLowerCase().includes(query.toLowerCase())) out.push({ key: `c:${id}`, column: id, dir: '', label: name, kind: 'column', depth: 0, off: offIn(id, ''), tip });
        if (listed && typeof listed === 'object' && 'dirs' in listed) {
          for (const dir of listed.dirs) out.push({ key: `d:${id}:${dir}`, column: id, dir, label: nameOf(dir), kind: 'dir', depth: 0, off: offIn(id, dir), hint: [name, ...parentOf(dir).split('/').filter(Boolean)].join(' › '), tip, ...(listed.pages[dir] ? { page: listed.pages[dir] } : {}) });
        }
        continue;
      }
      const isOpen = open.has(id);
      out.push({ key: `c:${id}`, column: id, dir: '', label: name, kind: 'column', depth: 0, off: offIn(id, ''), open: isOpen, tip });
      if (isOpen && listed && typeof listed === 'object' && 'dirs' in listed) {
        for (const dir of listed.dirs) out.push({ key: `d:${id}:${dir}`, column: id, dir, label: nameOf(dir), kind: 'dir', depth: dir.split('/').length, off: offIn(id, dir), tip, ...(listed.pages[dir] ? { page: listed.pages[dir] } : {}) });
      }
    }
    return out;
  }, [columns, lists, open, query, ws]); // eslint-disable-line react-hooks/exhaustive-deps

  // 键盘走到的那一行（只在能选的行之间走；筛选以后回到第一行）
  const usable = rows.map((row, index) => (row.off ? -1 : index)).filter(index => index >= 0);
  useEffect(() => setActive(0), [query]);
  const at = usable.length ? usable[Math.min(active, usable.length - 1)] : -1;
  useEffect(() => { list.current?.querySelector('.menu-item.active')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  const pick = (row: Row) => {
    if (row.off) return;
    close();
    void movePicks(set, { column: row.column, dir: row.dir });
  };
  const toggle = (id: string, now?: boolean) => setOpen(was => {
    const next = new Set(was);
    if (now ?? !next.has(id)) next.add(id); else next.delete(id);
    return next;
  });
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && usable.length) {
      e.preventDefault();
      const index = Math.min(active, usable.length - 1);
      setActive((index + (e.key === 'ArrowDown' ? 1 : usable.length - 1)) % usable.length);
    } else if (e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      if (q.trim() === query) pick(rows[at]);
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && at >= 0 && rows[at].kind === 'column' && !q && rows[at].column !== set.column && (e.key === 'ArrowRight' || rows[at].open)) {
      // 别的栏那一行：→ 读出它的文件夹，← 收起
      e.preventDefault();
      toggle(rows[at].column, e.key === 'ArrowRight');
    } else if (back && e.key === 'ArrowLeft' && !q) {
      e.preventDefault();
      back();
    }
  };

  const shown = (id: string) => {
    const listed = listOf(id);
    if (listed === 'loading') return <div className="menu-empty mp-note" style={{ '--depth': 1 } as CSSProperties}>{t('正在读取…')}</div>;
    if (listed && 'error' in listed) return <div className="menu-empty mp-note" style={{ '--depth': 1 } as CSSProperties}>{t('读不出来：{0}', listed.error)}</div>;
    if (listed && listed.cut > 0) return <div className="menu-empty mp-note" style={{ '--depth': 1 } as CSSProperties}>{t('还有 {0} 个文件夹没有列出，输入名字筛选', listed.cut)}</div>;
    return null;
  };

  let other = false;
  return (
    <>
      <div className="pop-search" data-own-keys={back ? '' : undefined}>
        <input ref={input} data-menu-focus={back ? '' : undefined} className="pop-input" autoComplete="off"
          aria-label={back ? t('移动到文件夹') : t('移动到…')}
          placeholder={back ? t('搜索文件夹…') : set.picks.length > 1 ? t('把 {0} 项移动到…', set.picks.length) : t('移动到…')}
          value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKeyDown} />
      </div>
      <div className="pop-list" ref={list}>
        {rows.map((row, index) => {
          // 「其他文件夹」的小标题在第一个别的栏前面
          const head = row.column !== set.column && !other ? (other = true) : false;
          const chevron = row.kind === 'column' && !query && row.column !== set.column;
          const onChevron = (e: MouseEvent<HTMLButtonElement>) => { e.stopPropagation(); toggle(row.column); };
          return (
            <div key={row.key} className="mp-group">
              {head && <div className="menu-head">{t('其他文件夹')}</div>}
              <div
                className={cls('menu-item', index === at && 'active', row.off && 'off')}
                style={{ '--depth': row.depth } as CSSProperties}
                aria-disabled={row.off ? true : undefined}
                data-column={row.column}
                data-dir={row.dir}
                data-kind={row.kind}
                data-page={row.page?.format}
                data-tip={row.off ?? row.tip ?? (row.page ? t('成为「{0}」的子页面', pageLabel(row.page)[0]) : undefined)}
                onMouseMove={() => { const spot = usable.indexOf(index); if (spot >= 0 && spot !== active) setActive(spot); }}
                onClick={() => pick(row)}
              >
                {chevron
                  ? <button type="button" className="mp-chevron" tabIndex={-1} aria-expanded={row.open} aria-label={row.open ? t('折叠') : t('展开')} onClick={onChevron}><Icon name="chevron" /></button>
                  : <span className="mp-chevron" aria-hidden="true" />}
                {row.page
                  ? <span className="mi-icon"><PageIcon icon={row.page.icon && !row.page.icon.startsWith('assets/') ? row.page.icon : undefined} fallback={PAGE_ICONS[row.page.format] ?? 'page'} /></span>
                  : <span className="mi-icon"><Icon name={row.kind === 'column' ? 'sidebar' : 'folderClosed'} /></span>}
                <span className="mi-label" data-tip-cut={back && !row.off && !row.tip && !row.page ? '' : undefined}>{row.page ? (([stem, ext]) => <>{stem}{ext && <span className="row-ext">{ext}</span>}</>)(pageLabel(row.page)) : row.label}</span>
                {row.hint && <span className="mi-kbd" data-tip-cut="">{row.hint}</span>}
              </div>
              {!query && row.kind === 'column' && (row.column === set.column || row.open) && shown(row.column)}
            </div>
          );
        })}
        {query && !rows.length && (wanted.some(id => listOf(id) === 'loading') ? <div className="menu-empty">{t('正在读取…')}</div> : <div className="menu-empty">{t('没有匹配的文件夹')}</div>)}
      </div>
    </>
  );
}

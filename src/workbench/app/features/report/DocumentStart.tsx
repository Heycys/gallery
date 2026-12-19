import type { ReactNode } from 'react';
import { t } from '../../../../shared/i18n/index.mjs';
import { Icon, PageIcon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { MOD } from '../../lib/util';
import { foldersStore, revealFolderDoc, trashingAt, trashingStore } from '../../state/folders';
import { setExpanded } from '../../state/sidebar';
import { openReport } from '../../state/navigation';
import { recentlyLeft } from '../../state/recall';
import { keyEntry } from '../../state/tabs';
import { clickIntent } from '../../state/tabOpen';
import { reportTitle, type WorkspaceState } from '../../workspace/store';
import { iconOfFile } from '../preview/kinds';
import { openSearch } from '../search/SearchModal';
import { newOrAddFolder } from '../sidebar/FolderForm';
import './document-start.css';

/** With documents, but no active view. Never surface an unlisted path or a disconnected folder. */
export function DocumentStart({ ws, empty }: { ws: WorkspaceState; empty: ReactNode }) {
  const levels = useStore(foldersStore, state => state.levels);
  const trashing = useStore(trashingStore);
  const recent = new Set(recentlyLeft().map(keyEntry));
  const available = Object.values(ws.reports).filter(report => {
    const folder = report.workspace && ws.folders[report.workspace];
    return !report.unlisted && folder && folder.there && !folder.replaced && !folder.loose
      && !trashingAt(trashing, report.workspace!, report.rel ?? '');
  });
  const known = new Map(available.map(report => [report.slug, report]));
  const visited = [...recent].filter(slug => known.has(slug)).map(slug => known.get(slug)!);
  const list = (visited.length ? visited : available).slice(0, 5);
  const location = (doc: typeof list[number]) => [ws.folders[doc.workspace!].name, ...(doc.rel ?? '').split('/').slice(0, -1)].join(' / ');
  const samePlace = list.length > 0 && list.every(doc => location(doc) === location(list[0]));
  // The sidebar loads one level at a time. An empty root can still contain a whole library.
  // Reuse its directory counts and only expand a branch when the reader picks it.
  const roots = Object.entries(ws.folders).filter(([, info]) => info.there && !info.replaced && !info.loose);
  type Shortcut = { id: string; name: string; dir: string; parent: string; icon?: string };
  const folders = list.length ? [] : roots.flatMap<Shortcut>(([id, info]) => {
    const root = levels[id]?.[''];
    if (root === 'loading') return [];
    if (!root || 'error' in root) return [{ id, name: info.name, dir: '', parent: '' }];
    return root.folders.filter(f => f.name.toLowerCase() !== 'assets' && !f.paired && f.count !== 0 && !trashingAt(trashing, id, f.path))
      .map(f => ({ id, name: f.name, dir: f.path, parent: roots.length > 1 ? info.name : '', icon: f.icon }));
  }).slice(0, 5);
  if (!list.length && !folders.length) {
    if (roots.some(([id]) => levels[id]?.[''] === 'loading')) {
      return <div className="report-state wait"><p className="muted">{t('正在读取文档…')}</p></div>;
    }
    return empty;
  }
  const reveal = (id: string, dir: string) => {
    setExpanded(true);
    revealFolderDoc(id, dir);
    requestAnimationFrame(() => {
      const section = document.querySelector(`.section[data-folder="${CSS.escape(id)}"]`);
      const row = section?.querySelector<HTMLElement>(`.row[data-path="${CSS.escape(dir)}"]`) ?? section?.querySelector<HTMLElement>('.sec-toggle');
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: 'nearest' });
    });
  };
  return (
    <div className="doc-start">
      <div className="doc-start-inner">
        <div className="doc-start-title">
          <h2>{t('选择文档')}</h2>
          <button type="button" className="dialog-btn" onClick={e => newOrAddFolder(e.currentTarget)}><Icon name="composeNew" />{t('新建文档')}</button>
        </div>
        <button type="button" className="doc-start-search" onClick={openSearch}>
          <Icon name="search" />{t('搜索文档…')}<kbd>{MOD}K</kbd>
        </button>
        {!!list.length && <>
          <h3>{visited.length ? t('最近打开') : samePlace ? location(list[0]) : t('可用文档')}</h3>
          {list.map(doc => (
            <button className="doc-start-file" key={doc.slug} data-tip={doc.rel} data-tip-delay={650}
              onClick={e => void openReport(doc.slug, { intent: clickIntent(e) })}
              onMouseDown={e => { if (e.button === 1) e.preventDefault(); }}
              onAuxClick={e => { if (e.button === 1) { e.preventDefault(); void openReport(doc.slug, { intent: 'new' }); } }}>
              <span className="pg-icon"><PageIcon icon={doc.icon} fallback={iconOfFile(doc.name ?? doc.title, doc.format)} /></span>
              <span>{reportTitle(doc)}</span>{!samePlace && <small>{location(doc)}</small>}
            </button>
          ))}
        </>}
        {!!folders.length && <>
          <h3>{t('在侧边栏中展开')}</h3>
          {folders.map(folder => (
            <button type="button" className="doc-start-file doc-start-folder" key={folder.id + ':' + folder.dir}
              onClick={() => reveal(folder.id, folder.dir)}>
              <span className="pg-icon"><PageIcon icon={folder.icon} fallback="folderClosed" /></span>
              <span>{folder.name}</span>{folder.parent && <small>{folder.parent}</small>}
            </button>
          ))}
        </>}
      </div>
    </div>
  );
}

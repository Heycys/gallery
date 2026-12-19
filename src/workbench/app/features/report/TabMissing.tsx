import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { closeTab, extensionEntry, fileParts, type Current } from '../../state/navigation';
import { tabFilesStore } from '../../state/tabFiles';
import { docTabs, tabsStore } from '../../state/tabs';
import { spotLabel } from '../../workspace/collections';
import { workspaceStore } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';
import './file-info.css';

/**
 * 标签开着的找不到了（TB7，docs/workbench.md「A tab follows its file」）：开着两个以上标签时，活动标签的文件（或自定义页、扩展的条目、「全部文件」里的文件）
 * 不在了，标签留着、变灰，文档区是这一页（和收藏、合集里缺失的那一篇同一个说法：上次在哪、为什么；不猜同名文件，不给候选）。
 * 文件回来了（撤销删除、从回收站还原、文件夹加回）自己接上：state/tabFiles.ts 再问到它在，这一页就换成文档。下面「关闭标签页」
 */
export function TabMissing({ target }: { target: Current }) {
  const fact = useStore(tabFilesStore, files => (target.kind === 'document' ? files[target.slug] : undefined));
  const folders = useStore(workspaceStore, ws => ws.folders);
  const count = useStore(tabsStore, state => state.tabs.length);
  const tab = docTabs.tabOf(target);
  const known = fact?.missing ? fact : null;
  const raw = known?.name || tab?.title || '';
  const name = known?.format === 'gallery-html' ? raw.replace(/\.html?$/i, '') : raw;
  const where = known?.path ? spotLabel((known.folder && folders[known.folder]?.name) || '', known.path).replace(/^ › /, '') : '';
  const said = target.kind === 'page' ? t('这个页面已删除。')
    : target.kind === 'extension' ? (extensionEntry(target.slug) ? t('没有找到这个页面。') : t('这个条目已被扩展移除'))
    : target.kind === 'file' && isPreviewGrantId(fileParts(target.slug).id) ? t('它已从侧栏的「单独打开的文件」里移除：再打开这个文件就又能看了。')
    : target.kind === 'file' ? t('它所在的文件夹已从侧栏移除，或现在找不到。')
    : !known ? t('正在确认它现在在哪里…')
    : known.why === 'trashed' ? t('它在回收站里：从回收站还原后会自动接上。')
    : known.why === 'folder' ? t('它所在的文件夹已从侧栏移除：重新添加那个文件夹后会自动接上。')
    : known.why === 'away' ? t('它所在的文件夹现在找不到（移动了、改了名，或在没接上的盘上）。')
    : t('文件不在原处了：可能被删除，或在 Gallery 没开着的时候移走了。');
  const fileName = target.kind === 'file' ? fileParts(target.slug).rel.split('/').pop() ?? '' : '';
  const title = name || fileName;
  return (
    <div className="file-info tab-missing" role="region" aria-label={t('找不到的文档')} data-why={known?.why ?? (target.kind === 'document' ? 'asking' : target.kind)}>
      <div className="file-info-body">
        <span className="file-info-icon tab-missing-icon"><Icon name="fileMissing" /></span>
        <h1 className="file-info-name">{title ? t('找不到「{0}」', title) : t('找不到这份文档')}</h1>
        <p className="file-info-said">{where ? `${t('上次在 {0}。', where)} ${said}` : said}</p>
        {count > 1 && tab && (
          <div className="file-info-actions">
            <button type="button" className="dialog-btn" onClick={() => void closeTab(tab.id)}><Icon name="close" /><span>{t('关闭标签页')}</span></button>
          </div>
        )}
      </div>
    </div>
  );
}

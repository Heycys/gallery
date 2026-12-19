import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { allFilesOf, treeStore } from '../../state/tree';
import { workspaceStore } from '../../workspace/store';
import type { Report } from '../../workspace/types';
import { openFolderSettings } from '../sidebar/FolderSettings';
import { t } from '../../../../shared/i18n/index.mjs';
import './unlisted.css';

/**
 * 打开着的文档侧栏不列它时（A3，docs/folders.md「Opened by path」）：页面上面一行说为什么——按路径打开的（在 .claude、node_modules、
 * .git 里，.gitignore 或文件夹设置排除了它，锁文件，按路径打开时才登记的格式，不认识、按文本显示的），或者文件夹设置不显示这种格式
 * （新建了照样打开，Q7：旁边「文件夹设置…」打开那一栏的设置）。原因是服务器给的（folder-runtime.mjs unlistedOf：Report 的 unlisted、
 * unlistedAt）。侧栏列着的文档没有这一行
 */
export function UnlistedNote({ slug }: { slug: string }) {
  const report = useStore(workspaceStore, s => s.reports[slug]);
  // unlisted 只说明「文档」视图的筛选原因。「全部文件」按磁盘列出，开关按文件夹生效。
  const all = useStore(treeStore, s => !!report?.workspace && allFilesOf(s, report.workspace));
  if (!report?.unlisted || all) return null;
  const hidden = report.unlisted === 'hidden';
  return (
    <div className="unlisted-note" role="note" data-unlisted={report.unlisted}>
      <span className="unlisted-icon"><Icon name="migInfo" /></span>
      <span className="unlisted-words">{unlistedSaid(report)}</span>
      {hidden && report.workspace && (
        <button type="button" className="unlisted-action" onClick={e => openFolderSettings(e.currentTarget, report.workspace!, 'unlisted-folder-settings')}>{t('文件夹设置…')}</button>
      )}
    </div>
  );
}

/** 侧栏不列这篇的原因，读者的话（unlisted，决定它的那一段路径 unlistedAt：是它自己的路径 rel 时说的是这个文件，不然是它上面的文件夹） */
export function unlistedSaid(report: Pick<Report, 'unlisted' | 'unlistedAt' | 'rel'>): string {
  const at = report.unlistedAt ?? '';
  const itself = !at || at === report.rel;
  switch (report.unlisted) {
    case 'vcs': return t('{0} 是版本库自己的文件夹，侧栏不列里面的文件；这个文件只读打开，Gallery 不改它。', at);
    case 'dot': return itself ? t('侧栏不列以点开头的文件。') : t('{0} 是以点开头的文件夹，侧栏不列里面的文件。', at);
    case 'dependency': return t('{0} 是依赖、构建输出一类的文件夹，侧栏不列里面的文件。', at);
    case 'gitignore': return itself ? t('.gitignore 写了这个文件，侧栏不列它。') : t('.gitignore 写了 {0}，侧栏不列这个文件夹里的文件。', at);
    case 'exclude': return itself ? t('文件夹设置排除了这个文件，侧栏不列它。') : t('文件夹设置排除了 {0}，侧栏不列这个文件夹里的文件。', at);
    case 'lockfile': return t('侧栏不列锁文件一类的文件。');
    case 'open': return t('侧栏不列这类文件，按路径打开时才显示。');
    case 'unknown': return t('Gallery 不认识这种文件，按文本只读显示；侧栏不列它。');
    case 'hidden': return t('文件夹设置的「显示的格式」里没有这种文件，侧栏不列它。');
    default: return t('侧栏不列这个文件。');
  }
}

import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { workspaceStore } from '../../workspace/store';
import { addLooseFolder } from '../../workspace/commands';
import { t } from '../../../../shared/i18n/index.mjs';
import './unlisted.css';

/**
 * 单独打开的文件（2b）引用旁边的文件被挡住时（FA4，docs/folders.md「Files opened by themselves」）：页面上面一行说 Gallery 只单独打开了这一个文件，
 * 旁边「添加所在的文件夹」（侧栏行菜单的同一个命令，commands.ts addLooseFolder）。服务器只说有没有（这篇的事实 looseBlocked：页面要过它的文件夹里
 * 别的文件、围栏挡了；src/server/loose-refused.mjs），不说个数（没滚到的图片还没要过）。样子和侧栏不列这篇时的那一行一样（UnlistedNote、unlisted.css）
 */
export function LooseNote({ slug }: { slug: string }) {
  const report = useStore(workspaceStore, s => s.reports[slug]);
  const folder = useStore(workspaceStore, s => (report?.workspace ? s.folders[report.workspace] : undefined));
  if (!report?.looseBlocked || !folder?.loose) return null;
  return (
    <div className="unlisted-note loose-note" role="note" data-loose="blocked">
      <span className="unlisted-icon"><Icon name="migInfo" /></span>
      <span className="unlisted-words">{t('Gallery 只单独打开了这一个文件，它引用的旁边的文件（图片、链接、样式）没有显示。')}</span>
      <button type="button" className="unlisted-action" data-tip={folder.root} onClick={() => void addLooseFolder(folder.root)}>{t('添加所在的文件夹')}</button>
    </div>
  );
}

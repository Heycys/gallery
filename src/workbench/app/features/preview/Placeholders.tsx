import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import { folderPathOf, revealFolderPath } from '../../workspace/commands';
import { t } from '../../../../shared/i18n/index.mjs';
import { FileFacts } from './FileFacts';
import { openWithSystem } from './actions';
import type { ViewerProps } from './FileView';

/**
 * 文件视图的占位（媒体查看 P3）：没有视图的种类在 VIEWERS（FileView.tsx）里用这一张卡片（图片、PDF、音视频都有自己的视图了：ImageView.tsx、PdfView.tsx、MediaView.tsx），
 * 壳、出错、刷新、释放照常：种类图标、大小、修改时间、位置，「用默认程序打开」「在文件夹中显示」
 */
export function FilePlaceholder({ id, rel, row, facts }: ViewerProps) {
  const full = folderPathOf(id, rel) ?? rel;
  return (
    <div className="file-info file-view-card">
      <div className="file-info-body">
        <span className="file-info-icon"><Icon name={row.icon as IconName} /></span>
        <FileFacts className="file-info-facts" facts={facts} full={full} />
        <div className="file-info-actions">
          <button type="button" className="dialog-btn" onClick={() => void openWithSystem(id, rel)}><Icon name="external" /><span>{t('用默认程序打开')}</span></button>
          <button type="button" className="dialog-btn" onClick={() => void revealFolderPath(id, rel)}><Icon name="folder" /><span>{t('在文件夹中显示')}</span></button>
        </div>
      </div>
    </div>
  );
}

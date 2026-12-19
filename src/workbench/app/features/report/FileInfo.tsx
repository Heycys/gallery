import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { fileParts, openReport } from '../../state/navigation';
import * as api from '../../workspace/api';
import { copyFolderPath, externalEditorTip, folderPathOf, openInExternalEditor, revealFolderPath } from '../../workspace/commands';
import { learnFolderDocs } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';
import { FileFacts } from '../preview/FileFacts';
import { splitName } from '../sidebar/SidebarFolder';
import './file-info.css';

/**
 * 「全部文件」里打不开的一个文件的信息页（A4，docs/folders.md「All files」，docs/workbench.md「Local folder columns」）：Gallery 不认识、也不是文本的文件
 * （压缩包、Office 文件……：按路径打开时服务器答 415 unknown；旧版 Excel 文件 .xls、.xlt、.xlsb 从不当文本读，这一页按它的 office 说是什么、怎么在这里看），和链接（符号链接、目录联接：Gallery 不跟着它打开）。图片、PDF、音视频不在这里：
 * 它们进文件视图（features/preview/FileView.tsx，媒体查看 P3），这一页只是未知文件和文件视图认不出的（名字像图片、其实是链接）的退路。
 * 写着文件名（主标识是真实的文件名，扩展名淡一点）、一句为什么不能在这里打开、大小、修改时间、在电脑上的位置（链接还有它指向哪里：FileFacts.tsx，和文件视图共用）。下面是复制路径、在文件夹中显示，
 * 名字说得出格式的（open.external 管着的，文本、代码）多一个在外部编辑器中打开。文件变了（同一层的 entries 事件）重新读一次；
 * 文件已经登记成一篇文档（Agent 刚把它写成了文本、别处打开过）时多一个「打开」。地址是 #~fp-<文件夹 id>?file=<相对路径>（navigation.ts）
 */
type Facts = api.EntryFacts | 'loading' | 'missing' | { error: string };

export function FileInfo({ slug }: { slug: string }) {
  const { id, rel } = fileParts(slug);
  const [facts, setFacts] = useState<Facts>('loading');
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    api.folderEntry(id, rel).then(found => { if (live) setFacts(found); }, (error: Error & { reason?: string }) => {
      if (live) setFacts(error.reason === 'missing' ? 'missing' : { error: error.message });
    });
    return () => { live = false; };
  }, [id, rel, round]);
  // 它那一层变了（state/folders.ts 也在听同一条）：再读一次
  useEffect(() => api.onEntriesChange(message => { if (message === id || message.startsWith(`${id} `)) setRound(value => value + 1); }), [id]);

  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const [stem, ext] = splitName(name);
  const full = folderPathOf(id, rel) ?? rel;
  if (facts === 'loading') return <div className="file-info wait" />;
  const found = typeof facts === 'object' && !('error' in facts) ? facts : null;
  const said = facts === 'missing' ? t('找不到这个文件：它可能已被移动、改名或删除。')
    : !found ? t('这个文件读不出来：{0}', (facts as { error: string }).error)
    : found.kind === 'link' ? t('这是一个链接（符号链接或目录联接）：Gallery 不跟着它打开。')
    : found.kind === 'dir' ? t('这是一个文件夹。')
    : found.doc ? t('Gallery 能打开这个文件。')
    // 旧版 Excel 文件（.xls、.xlt、.xlsb）：不是格式，也不当文本读；说它是什么、怎么在这里看
    : found.office === 'xlsb' ? t('这是二进制工作簿（.xlsb），Gallery 只能显示 .xlsx。用 Excel 或 WPS 另存为 .xlsx 就能在这里看。')
    : found.office ? t('这是旧版 Excel 文件（{0}），Gallery 只能显示 .xlsx。用 Excel 或 WPS 另存为 .xlsx 就能在这里看。', ext.toLowerCase())
    : t('Gallery 不能打开这种文件。可以在文件夹中找到它，用别的程序打开。');
  const open = () => {
    if (!found?.doc) return;
    learnFolderDocs(id, null, [found.doc]);
    void openReport(`~${id}/${found.doc.id}`, { reveal: false });
  };
  return (
    <div className="file-info" data-file={rel} data-kind={found?.kind ?? 'missing'}>
      <div className="file-info-body">
        <span className="file-info-icon"><Icon name={found?.kind === 'link' ? 'link' : facts === 'missing' ? 'fileMissing' : found?.office ? 'sheets' : 'page'} /></span>
        <h1 className="file-info-name">{stem}{ext && <span className="file-info-ext">{ext}</span>}</h1>
        <p className="file-info-said">{said}</p>
        {found && <FileFacts className="file-info-facts" facts={found} full={full} />}
        {facts === 'missing' && <p className="file-info-path file-info-gone">{full}</p>}
        <div className="file-info-actions">
          {found?.doc && <button type="button" className="dialog-btn primary" onClick={open}>{t('打开')}</button>}
          <button type="button" className="dialog-btn" onClick={() => copyFolderPath(id, rel)}><Icon name="fileCode" /><span>{t('复制路径')}</span></button>
          {found && <button type="button" className="dialog-btn" onClick={() => void revealFolderPath(id, rel)}><Icon name="folder" /><span>{t('在文件夹中显示')}</span></button>}
          {found?.kind === 'file' && found.format && !found.doc && (
            <button type="button" className="dialog-btn" data-tip={externalEditorTip(found.format, rel)} onClick={() => void openInExternalEditor(id, rel)}><Icon name="filePen" /><span>{t('在外部编辑器中打开')}</span></button>
          )}
        </div>
      </div>
    </div>
  );
}

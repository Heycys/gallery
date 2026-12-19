import { cls } from '../../lib/util';
import type * as api from '../../workspace/api';
import { sizeSaid } from '../../../../shared/media.mjs';
import { language, t } from '../../../../shared/i18n/index.mjs';

/**
 * 一个文件的几样事实（媒体查看 P3）：大小（文件夹没有）、修改时间、在电脑上的位置（full：完整路径），链接还有它指向哪里。
 * 「全部文件」的信息页（features/report/FileInfo.tsx，className file-info-facts）、文件视图的出错页和占位、文件视图 ··· 里的「详情」小卡共用这一份。
 * 大小和「···」底部的元信息同一个写法（KB、MB：shared/media.mjs sizeSaid）
 */
export function FileFacts({ facts, full, className }: { facts: api.EntryFacts; full: string; className?: string }) {
  return (
    <dl className={cls('file-facts', className)}>
      {facts.kind !== 'dir' && <><dt>{t('大小')}</dt><dd>{sizeSaid(facts.size)}</dd></>}
      <dt>{t('修改时间')}</dt><dd>{new Date(facts.mtime).toLocaleString(language === 'en' ? 'en' : 'zh-CN')}</dd>
      <dt>{t('位置')}</dt><dd className="file-info-path file-facts-path">{full}</dd>
      {facts.to && <><dt>{t('指向')}</dt><dd className="file-info-path">{facts.to}</dd></>}
    </dl>
  );
}

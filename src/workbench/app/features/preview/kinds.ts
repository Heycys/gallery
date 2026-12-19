import { fileKindOf, officeOf, previewOf } from '../../../../shared/format-rows.mjs';
import type { IconName } from '../../components/icons';
import { FORMAT_ICONS } from '../sidebar/SidebarFolder';

/**
 * 一个文件按名字是哪一种（媒体查看 P3，docs/workbench.md「File views」）：侧栏、快速打开、标签和文件视图都问这一处，图标和打开的方式跟着一起走。
 * 判断本身在共享的格式表里（src/shared/format-rows.mjs fileKindOf：先格式，再预览类，都不是的是未知文件），这里只把它换成工作台的图标
 */

/** 一种预览类（图片、PDF、音频、视频）的行：fileKindOf 答 preview 时的 row */
export type PreviewRow = NonNullable<ReturnType<typeof previewOf>>;

/**
 * 一个文件的图标：format 是服务器说的格式（登记过的文档、名字说得出格式的文件），有就照格式的图标（SidebarFolder.tsx FORMAT_ICONS）；
 * 没有就看名字：预览类用它那一行上的 icon（fileImage、filePdf、fileAudio、fileVideo），别的是一页纸
 */
export function iconOfFile(name: string, format?: string | null): IconName {
  if (format) return FORMAT_ICONS[format] ?? 'page';
  const kind = fileKindOf(name);
  if (kind.kind === 'format') return FORMAT_ICONS[kind.row.id] ?? 'page';
  // 旧版 Excel 文件（.xls、.xlt、.xlsb：不是格式，信息页说怎么看）：工作簿的图标，和 .xlsx 的是同一个
  if (officeOf(name)) return 'sheets';
  return kind.kind === 'preview' ? (kind.row.icon as IconName) : 'page';
}

/** 名字说它是预览类的那一行，不是的 null（「全部文件」里点开它直接进文件视图，不问 facts、不走 locate） */
export const previewOfName = (name: string): PreviewRow | null => previewOf(name);

import { toast } from '../../components/Toast';
import * as api from '../../workspace/api';
import { copyFolderPath, importIntoFolder } from '../../workspace/commands';
import { workspaceStore } from '../../workspace/store';
import { t, told } from '../../../../shared/i18n/index.mjs';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';

/**
 * 用默认程序打开（文件视图的 ···、出错页和占位，媒体查看 P3）：服务器对预览类只用系统自己给这种文件设的程序（src/workbench/external-editor.mjs 的 own，
 * 不走 external-editor.json）；没打开时说一句，带「复制路径」
 */
export async function openWithSystem(id: string, rel: string) {
  try {
    // 单独查看的一个文件（预览授权，媒体查看 P7）：它自己的路由，服务器先确认它还是授权时的那一个文件
    const answer = isPreviewGrantId(id) ? await api.grantAction(id, 'open-system') : await api.openExternalEditor({ folder: id, path: rel });
    if (!answer.opened) { const why = told(answer); toast(why ? t('没能用默认程序打开：{0}', why) : t('没能用默认程序打开'), { duration: 6000, action: t('复制路径'), onAction: () => copyFolderPath(id, rel) }); }
  } catch (error) {
    toast((error as Error).message || t('操作失败'), { duration: 6000 });
  }
}

/**
 * 导入为文档（PDF 文件视图的 ···，媒体查看 P5b）：照这一版的字节（entry-file，带戳）另建一篇 Gallery 文档，走现有的 PDF 导入（workspace/commands.ts importIntoFolder）：
 * 文件夹里的建在它旁边（同一层），单独查看的（预览授权）建进「我的文档」。原件只读，一个字节不改。取不到这一版的字节时说一句
 */
export async function importAsDocument(id: string, rel: string, name: string, stamp: string) {
  const into = isPreviewGrantId(id) ? { id: workspaceStore.get().unified?.default?.id ?? null, dir: '' } : { id, dir: rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '' };
  if (!into.id) { toast(t('没有「我的文档」，不能导入'), { duration: 6000 }); return; }
  let file: File;
  try {
    const response = await fetch(api.folderEntryFile(id, rel, stamp), { cache: 'no-store' });
    if (!response.ok) throw new Error(response.status === 412 ? t('文件刚刚换了一版，再试一次') : t('读不到这个文件'));
    file = new File([await response.blob()], name, { type: 'application/pdf' });
  } catch (error) {
    toast(t('导入失败：{0}', (error as Error).message), { tone: 'error', duration: 6000 });
    return;
  }
  await importIntoFolder([file], into.id, into.dir);
}

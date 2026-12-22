import { useEffect } from 'react';
import { Icon } from '../../components/Icon';
import { toast } from '../../components/Toast';
import { useStore } from '../../lib/store';
import { allFilesOf, treeStore } from '../../state/tree';
import { workspaceStore, type WorkspaceState } from '../../workspace/store';
import { addLooseFolder } from '../../workspace/commands';
import type { Report } from '../../workspace/types';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 文件的两种说明（0.5.2，docs/workbench.md「A document's notices」）：原来是顶栏下面、页面上面常驻的一行（LooseNote、UnlistedNote），
 * 挤正文，小窗口和分屏里尤其明显（排查记录 4.4）；现在不占行：
 * - 单独打开的文件（2b）的页面要过它旁边的文件、被挡住了（FA4：这篇的事实 looseBlocked；src/server/loose-refused.mjs）；
 * - 侧栏不列这篇（A3：按路径打开的、隐藏的格式新建的，迁移留在原处、读者收起来了的（leftover，0.5.2，sidebar/LeftoversNote.tsx），服务器给的原因 unlisted、
 *   unlistedAt；folder-runtime.mjs unlistedOf）。「全部文件」按磁盘列，不说。
 * 第一次显示出来时在这一栏底部短暂说一次（DocNotice，工作台的提示条，「减少通知」照提示条自己的规矩）；之后在顶栏「···」底部查得到（fileStateOf，Topbar.tsx），
 * 「添加所在的文件夹」「文件夹设置…」也在那里。不自动添加文件夹，也不多给文件读的权限
 */

/** 单独打开的文件引用的旁边的文件没有显示时说的话（提示条和「···」底部同一句） */
export const looseSaid = () => t('Gallery 只单独打开了这一个文件，它引用的旁边的文件（图片、链接、样式）没有显示。');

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
    case 'leftover': return t('这是迁移时留在原处的旧资料，已经收起来了，侧栏不列它。');
    default: return t('侧栏不列这个文件。');
  }
}

/**
 * 这篇现在要说的（没有是 null）：kind 是哪一种（loose：旁边的文件被挡住了；unlisted：侧栏不列），said 是读者的话；
 * looseRoot：单独打开的文件所在的文件夹（「添加所在的文件夹」，被挡没被挡都有，和侧栏那一行的菜单一样）；
 * settings：侧栏因为文件夹设置不列它时（「显示的格式」，收起来的迁移留下的旧资料），那个文件夹的 id（「文件夹设置…」）。all：它所在的那一栏开着「全部文件」
 */
export interface FileState { kind: 'loose' | 'unlisted' | null; said: string | null; looseRoot: string | null; settings: string | null }
export function fileStateOf(report: Report | undefined, ws: Pick<WorkspaceState, 'folders'>, all: boolean): FileState {
  const folder = report?.workspace ? ws.folders[report.workspace] : undefined;
  const looseRoot = folder?.loose ? folder.root : null;
  if (report?.looseBlocked && looseRoot) return { kind: 'loose', said: looseSaid(), looseRoot, settings: null };
  if (report?.unlisted && !all) return { kind: 'unlisted', said: unlistedSaid(report), looseRoot, settings: (report.unlisted === 'hidden' || report.unlisted === 'leftover') && report.workspace ? report.workspace : null };
  return { kind: null, said: null, looseRoot, settings: null };
}

/** 「···」底部说这篇状态的一行（.menu-foot 里，文件信息的下面）：一个圆圈 i，字可以折行 */
export function FileStateLine({ said }: { said: string }) {
  return <span className="tb-file-state" data-file-state=""><Icon name="migInfo" /><span>{said}</span></span>;
}

/** 已经说过的（文档的 slug 和说的那一句）：一个窗口里同一篇的同一句只说一次，切回来、分屏两边都显示它都不再说 */
const told = new Set<string>();

/**
 * 一栏里显示着的文档第一次要说明时，在这一栏底部短暂说一次（hidden：折叠时看不见的另一栏，等它看得见再说）。
 * 侧栏不列它：日常的说明（routine），开着「减少通知」时不说，比平常的提示多留一会儿（一整句原因）；
 * 旁边的文件被挡住：带「添加所在的文件夹」（同一个命令，commands.ts addLooseFolder），带按钮的提示「减少通知」也照样说（Toast.tsx 的规矩）
 */
export function DocNotice({ slug, pane, hidden }: { slug: string; pane: string; hidden: boolean }) {
  const report = useStore(workspaceStore, s => s.reports[slug]);
  const folders = useStore(workspaceStore, s => s.folders);
  const all = useStore(treeStore, s => !!report?.workspace && allFilesOf(s, report.workspace));
  const state = fileStateOf(report, { folders }, all);
  const { kind, said, looseRoot } = state;
  useEffect(() => {
    if (hidden || !kind || !said) return;
    const key = `${slug}\n${said}`;
    if (told.has(key)) return;
    told.add(key);
    if (kind === 'loose' && looseRoot) toast(said, { routine: true, pane, action: t('添加所在的文件夹'), onAction: () => void addLooseFolder(looseRoot) });
    else toast(said, { routine: true, pane, duration: 4000 });
  }, [slug, kind, said, looseRoot, hidden, pane]);
  return null;
}

import type { MenuEntry } from '../../components/Menu';
import { copyFolderPath, copyRelativePath, revealFolderPath } from '../../workspace/commands';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 顶栏「更多」里每种格式都有的三项路径操作（A8，docs/workbench.md「The top bar」）：复制路径（它在这台电脑上的完整路径，可以直接告诉 Agent）、
 * 复制相对路径（相对它所在的文件夹，写进链接或告诉 Agent）、在文件夹中显示（系统的文件管理器打开它所在的文件夹并选中它）。
 * folder：它所在文件夹的 id，rel：它在文件夹里的相对路径（/ 分隔）；what：说的是「这个文件」还是「这个文件夹」（旧版 Gallery 文档的路径是它的文件夹）；
 * Gallery 和 Markdown 文档把完整路径称为「底稿路径」。临时授权的预览只有完整路径。
 */
export function pathEntries(folder: string, rel: string, { what = t('这个文件在电脑上的位置'), gallery = false, grant = false, gone = false }:
  { what?: string; gallery?: boolean; grant?: boolean; gone?: boolean } = {}): { copy: MenuEntry[]; reveal: MenuEntry[] } {
  return {
    copy: [{
      icon: 'fileCode', label: gallery ? t('复制底稿路径') : t('复制路径'),
      tip: gallery ? t('这份文档在电脑上的位置，可以直接告诉 Agent') : what,
      onSelect: () => copyFolderPath(folder, rel, gallery ? t('已复制底稿路径') : undefined),
      alternate: grant ? undefined : {
        icon: 'fileCode', label: t('复制相对路径'), tip: t('相对它所在的文件夹的路径'), onSelect: () => copyRelativePath(rel),
      },
    }],
    reveal: gone ? [] : [{ icon: 'folder' as const, label: t('在文件夹中显示'), onSelect: () => void revealFolderPath(folder, rel) }],
  };
}

/** 文档、源码和文件预览共用顺序。复制操作排在最前，窄栏收起的工具放在文件操作后。 */
export interface MoreGroups {
  copy?: MenuEntry[];
  /** 紧跟在复制路径下面、同一组（JSON 树的「展开层级 ›」，0.5.2：照排查记录 7.1 放在「复制路径」正下方） */
  afterPath?: MenuEntry[];
  reference?: MenuEntry[];
  view?: MenuEntry[];
  open?: MenuEntry[];
  transfer?: MenuEntry[];
  extra?: MenuEntry[];
  layout?: MenuEntry[];
  facts?: MenuEntry[];
}
export function moreEntries(paths: ReturnType<typeof pathEntries> | null, groups: MoreGroups, tools: MenuEntry[] = []): MenuEntry[] {
  const copy = [...(groups.copy ?? []), ...(paths?.copy ?? []), ...(groups.afterPath ?? []), ...(groups.reference ?? [])];
  const view = groups.view ?? [];
  const open = [...(paths?.reveal ?? []), ...(groups.open ?? [])];
  // A lone history action belongs with opening the file. Other single actions (convert,
  // save a copy, isolated preview, folded tools) follow the nearest related group.
  const actions: MenuEntry[][] = [];
  const add = (group: MenuEntry[] = []) => {
    if (!group.length) return;
    const previous = actions.at(-1);
    if (previous && (group.length === 1 || previous.length === 1)) previous.push(...group);
    else actions.push([...group]);
  };
  add(copy);
  if (view.length === 1) add([...view, ...open]);
  else { add(view); add(open); }
  add(groups.transfer);
  add(groups.extra);
  add(tools);
  add(groups.layout);
  if (groups.facts?.length) actions.push(groups.facts);
  return actions.flatMap((group, index): MenuEntry[] => index ? [{ kind: 'sep' }, ...group] : group);
}

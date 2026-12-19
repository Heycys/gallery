import { choose } from '../components/Dialog';
import { t } from '../../../shared/i18n/index.mjs';

/**
 * 移动、改名之前问链接的那一句（单项的 commands.ts renameFolderEntry、moveFolderEntry，批量的 workspace/batch.ts 共用；docs/workbench.md「Moving several」）。
 * 服务器的问句：count 是引用了它（们）的有几处，names 是前几个的名字，pages 是其中几个是普通网页（trash-many 起算进来，Gallery 从来不改普通网页里的地址：
 * 它自己的脚本、<base> 可能另有读法）。
 * - 有 Markdown 或 Gallery 文档引用：「有 N 篇文档引用了它，要一并更新链接吗？」（一并更新 / 只改名、只移动文件）；其中有网页时说明下面多一句「另有 M 个网页引用了它：Gallery 不改网页，那里的引用会失效」；
 * - 只有网页引用（batch-ui，原来照样问「一并更新」，选了以后网页只进「没能更新」，看着像失败）：「有 M 个网页引用了它」，说明 Gallery 不改网页、引用会失效，
 *   按钮「取消 / 仍然改名（仍然移动）」，选了就是 keep。
 * - Obsidian 库里属性（front matter）的链接有 Gallery 不改的（ob-relink：带锚点、类型标签，或者改了 YAML 会读成别的值；服务器的 props 是这样的文档有几篇，
 *   propsOnly 是其中再没有别的要改的）：一并更新的那一问在说明下面多一条「其中 N 篇属性里的链接……那几处会失效」；全是这种（加上网页）时没有可更新的，
 *   和只有网页一样问「取消 / 仍然改名（仍然移动）」，下面一条条说为什么改不了。
 * 答 'update' | 'keep'，Esc、取消是 null（什么都不改）。many：说的是一批（「它们」）
 */
export async function askLinks(asked: { count?: number; names?: string[]; pages?: number; props?: number; propsOnly?: number }, verb: 'rename' | 'move', many = false): Promise<'update' | 'keep' | null> {
  const count = asked.count ?? 0;
  const pages = Math.min(asked.pages ?? 0, count);
  const props = Math.min(asked.props ?? 0, count - pages);
  const propsOnly = Math.min(asked.propsOnly ?? 0, props);
  const names = asked.names ?? [];
  const list = count > names.length ? t('{0} 等', names.join(t('、'))) : names.join(t('、'));
  if (propsOnly > 0 && pages + propsOnly === count) {
    const choice = await choose({
      title: many ? t('有 {0} 篇文档引用了它们，Gallery 没法更新这些链接', count) : t('有 {0} 篇文档引用了它，Gallery 没法更新这些链接', count),
      message: verb === 'rename' ? t('{0}：改名以后这些引用会失效。', list) : t('{0}：移动以后这些引用会失效。', list),
      items: [
        t('{0} 篇的链接在属性里，带锚点、类型标签，或者改了 YAML 会读成别的值，Gallery 不改', propsOnly),
        ...(pages ? [t('{0} 个是网页，Gallery 不改网页里的地址', pages)] : []),
      ],
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'keep', label: verb === 'rename' ? t('仍然改名') : t('仍然移动'), primary: true }],
      cancelId: 'cancel',
    });
    return choice === 'keep' ? 'keep' : null;
  }
  if (pages > 0 && pages === count) {
    const choice = await choose({
      title: many ? t('有 {0} 个网页引用了它们', pages) : t('有 {0} 个网页引用了它', pages),
      message: verb === 'rename' ? t('{0}：Gallery 不改网页里的地址，改名以后这些引用会失效。', list) : t('{0}：Gallery 不改网页里的地址，移动以后这些引用会失效。', list),
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'keep', label: verb === 'rename' ? t('仍然改名') : t('仍然移动'), primary: true }],
      cancelId: 'cancel',
    });
    return choice === 'keep' ? 'keep' : null;
  }
  const choice = await choose({
    title: many ? t('有 {0} 篇文档引用了它们，要一并更新链接吗？', count - pages) : t('有 {0} 篇文档引用了它，要一并更新链接吗？', count - pages),
    message: pages ? (many ? t('{0}。另有 {1} 个网页引用了它们：Gallery 不改网页，那里的引用会失效。', list, pages) : t('{0}。另有 {1} 个网页引用了它：Gallery 不改网页，那里的引用会失效。', list, pages)) : list,
    ...(props ? { items: [t('其中 {0} 篇属性里的链接带锚点、类型标签，或者改了 YAML 会读成别的值，Gallery 不改，那几处会失效', props)] } : {}),
    actions: [{ id: 'keep', label: verb === 'rename' ? t('只改名') : t('只移动文件') }, { id: 'update', label: t('一并更新'), primary: true }],
    cancelId: 'cancel',
  });
  return choice === 'keep' || choice === 'update' ? choice : null;
}

/**
 * 「一并更新」以后没更新成的（服务器的 missed：网页从来不改，名字也在里面）里，除去事先说过的网页，真没更新成的有几篇。
 * pages 是问的时候说的网页个数（没问过、没有网页是 0）
 */
export const missedBesidesPages = (missed: string[] | undefined, pages = 0) => Math.max(0, (missed?.length ?? 0) - pages);

/**
 * 一并更新以后提示下面的一句：属性里的链接留着没改的那几篇（服务器的 propsLeft，ob-relink：带锚点、类型标签，或者改了 YAML 会读成别的值）；没有是 ''
 */
export function propsLeftSaid(propsLeft: string[] | undefined, most = 5): string {
  const names = propsLeft ?? [];
  if (!names.length) return '';
  const list = names.length > most ? t('{0} 等', names.slice(0, most).join(t('、'))) : names.join(t('、'));
  return t('{0} 篇文档属性里的链接没有改（带锚点、类型标签，或者改了 YAML 会读成别的值）：{1}', names.length, list);
}

/**
 * 页面同名的文件夹（子页面，docs/folders.md「Subpages」）里还有别的文件时，改名之前问的那一句（服务器答的 ask 'mixed'：folder 是文件夹的名字，
 * others 是别的文件有几个，names 是前几个的名字，cut 是数到上限还没数完）：「只改这一页」文件夹不动、这一对就散了，「连同文件夹一起」（主按钮），取消。
 * 答 'with' | 'without'，Esc、取消是 null（什么都不改）。移动时（move）是「只移这一页」「连同文件夹一起」，删除时（trash）是「只删这一页」「一起移到回收站」（第 4.7 节）
 */
export async function askMixed(asked: { folder?: string | object; others?: number; names?: string[]; cut?: boolean }, verb: 'rename' | 'move' | 'trash' = 'rename'): Promise<'with' | 'without' | null> {
  const names = asked.names ?? [];
  const others = asked.others ?? 0;
  const list = names.length ? (others > names.length || asked.cut ? t('{0} 等', names.join(t('、'))) : names.join(t('、'))) : '';
  const count = asked.cut ? t('很多个别的文件') : t('{0} 个别的文件', others);
  const choice = await choose({
    title: t('「{0}」文件夹里还有别的文件', typeof asked.folder === 'string' ? asked.folder : ''),
    message: list ? t('里面除了子页面还有 {0}（例如 {1}）。', count, list) : t('里面除了子页面还有 {0}。', count),
    actions: verb === 'trash'
      ? [{ id: 'cancel', label: t('取消') }, { id: 'without', label: t('只删这一页') }, { id: 'with', label: t('一起移到回收站'), primary: true, danger: true }]
      : [{ id: 'cancel', label: t('取消') }, { id: 'without', label: verb === 'move' ? t('只移这一页') : t('只改这一页') }, { id: 'with', label: t('连同文件夹一起'), primary: true }],
    cancelId: 'cancel',
  });
  return choice === 'with' || choice === 'without' ? choice : null;
}

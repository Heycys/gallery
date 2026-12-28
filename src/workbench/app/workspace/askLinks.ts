import { choose } from '../components/Dialog';
import { t } from '../../../shared/i18n/index.mjs';
import type { AcrossLeft, AcrossSample, NotWhole } from './api';
import { standToast } from '../components/Toast';

/**
 * 数的时候没看全时加的那一句（反链的列表、改名和移动的问句、删除的提示共用）：文件夹还在读，说还在读；读完了、但有的读不到（没有权限、太大），照实说，
 * 不说「还在读取」。看全了是 null
 */
export const notWholeSaid = (said: NotWhole | undefined): string | null => (said?.reading ? t('文件夹还在读取，可能不全') : said?.partial ? t('有的文件没有读到，可能不全') : null);
/** 要改的这一项里没能读到的文件夹，说出是哪几个（docs/folders.md「A folder never read」）；都读到了是 null */
export const unreadSaid = (said: NotWhole | undefined): string | null => {
  const names = said?.unread ?? [];
  if (!names.length) return null;
  return t('这里面没能读到：{0}', (said?.unreadCount ?? names.length) > names.length ? t('{0} 等', names.join(t('、'))) : names.join(t('、')));
};
/** 上面两句，问句里各占一行；unread 有时不再说笼统的那一句 */
const notWholeLines = (said: NotWhole): string[] => [said.reading || !said.unread?.length ? notWholeSaid(said) : null, unreadSaid(said)].filter((line): line is string => Boolean(line));
/** 改名、移动完了，文件夹还在读：还没读到的文档里的链接没有改，说一句（读完了、别处有的读不到时不说：每次改名都会冒出来）；它自己里面没读到的说出是哪个 */
export const linksUnseenSaid = (done: NotWhole | undefined): string | null =>
  [done?.reading ? t('文件夹还在读取，没读到的文档里的链接没有改') : null, unreadSaid(done)].filter(Boolean).join(t('；')) || null;
/** 改名、移动、删除一个还没读过的文件夹：服务器先把它读完再答（docs/folders.md「A folder never read」）。过了 0.8 秒还没答，左下角说「正在读取…」，答了就收起 */
/** said：等的时候说什么（删除已经点了确认的说「正在移到回收站…」） */
export async function whileReading<T>(asked: Promise<T>, said = t('正在读取…')): Promise<T> {
  let stop: (() => void) | null = null;
  const timer = window.setTimeout(() => { stop = standToast(said); }, 800);
  try {
    return await asked;
  } finally {
    window.clearTimeout(timer);
    (stop as (() => void) | null)?.();
  }
}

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
 * 答 'update' | 'keep'，Esc、取消是 null（什么都不改）。many：说的是一批（「它们」）。
 * across（移到另一个文件夹，0.5.2，docs/workbench.md「Moving into another folder」）：问法和同一个文件夹里一样，只多几行说明（askAcross）
 */
export async function askLinks(asked: { count?: number; names?: string[]; more?: boolean; pages?: number; props?: number; propsOnly?: number } & NotWhole, verb: 'rename' | 'move', many = false, across?: AcrossAsk): Promise<'update' | 'keep' | null> {
  if (across) return askAcross(asked, many, across);
  const count = asked.count ?? 0;
  const pages = Math.min(asked.pages ?? 0, count);
  const props = Math.min(asked.props ?? 0, count - pages);
  const propsOnly = Math.min(asked.propsOnly ?? 0, props);
  const names = asked.names ?? [];
  const list = count > names.length ? t('{0} 等', names.join(t('、'))) : names.join(t('、'));
  const unread = notWholeLines(asked);
  if (propsOnly > 0 && pages + propsOnly === count) {
    const choice = await choose({
      title: many ? t('有 {0} 篇文档引用了它们，Gallery 没法更新这些链接', count) : t('有 {0} 篇文档引用了它，Gallery 没法更新这些链接', count),
      message: verb === 'rename' ? t('{0}：改名以后这些引用会失效。', list) : t('{0}：移动以后这些引用会失效。', list),
      items: [
        t('{0} 篇的链接在属性里，带锚点、类型标签，或者改了 YAML 会读成别的值，Gallery 不改', propsOnly),
        ...(pages ? [t('{0} 个是网页，Gallery 不改网页里的地址', pages)] : []),
        ...unread,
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
      ...(unread.length ? { items: unread } : {}),
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'keep', label: verb === 'rename' ? t('仍然改名') : t('仍然移动'), primary: true }],
      cancelId: 'cancel',
    });
    return choice === 'keep' ? 'keep' : null;
  }
  const more = [...(props ? [t('其中 {0} 篇属性里的链接带锚点、类型标签，或者改了 YAML 会读成别的值，Gallery 不改，那几处会失效', props)] : []), ...unread];
  const choice = await choose({
    title: many ? t('有 {0} 篇文档引用了它们，要一并更新链接吗？', count - pages) : t('有 {0} 篇文档引用了它，要一并更新链接吗？', count - pages),
    message: pages ? (many ? t('{0}。另有 {1} 个网页引用了它们：Gallery 不改网页，那里的引用会失效。', list, pages) : t('{0}。另有 {1} 个网页引用了它：Gallery 不改网页，那里的引用会失效。', list, pages)) : list,
    ...(more.length ? { items: more } : {}),
    actions: [{ id: 'keep', label: verb === 'rename' ? t('只改名') : t('只移动文件') }, { id: 'update', label: t('一并更新'), primary: true }],
    cancelId: 'cancel',
  });
  return choice === 'keep' || choice === 'update' ? choice : null;
}

/**
 * 移到另一个文件夹时服务器多说的（docs/folders.md「Moved into another folder」）：where 是那一栏（和子文件夹）的叫法，wikis 是别的文档里会从 [[ ]] 转成
 * Markdown 链接的个数，left 是 Gallery 改不了的几类，sample 是别的文档里第一处要改的链接（改前、改后写在文件里的地址）
 */
export interface AcrossAsk { where: string; wikis?: number; left?: AcrossLeft; sample?: AcrossSample }

/**
 * 「Gallery 改不了」的那几类，一类一句（移到另一个文件夹的对话框和移完的提示共用；没有的不写）：网页、![[ ]] 嵌入和属性里的链接、
 * 旧文件夹里引用被搬走的图片和附件的地方、在另一个磁盘上的 Markdown 链接
 */
export function acrossLeftLines(left: AcrossLeft | undefined, many = false): string[] {
  const l = left ?? {};
  const lines: string[] = [];
  if (l.pages) lines.push(many ? t('{0} 个网页引用了它们：Gallery 不改网页，那里的链接会断开', l.pages) : t('{0} 个网页引用了它：Gallery 不改网页，那里的链接会断开', l.pages));
  const inner = (l.props ?? 0) + (l.embeds ?? 0);
  if (inner) lines.push(t('{0} 处是 ![[ ]] 嵌入或属性里的链接，Gallery 不改，会断开', inner));
  if (l.pictures) lines.push(t('{0} 处引用的图片或附件跟着搬走了：Gallery 不显示文件夹外面的图片，这几处不改', l.pictures));
  if (l.drives) lines.push(t('{0} 处在另一个磁盘上：Markdown 里写不了相对路径，不改', l.drives));
  return lines;
}

/**
 * 移到另一个文件夹以后，提示下面的几句（单项、批量共用）：转成了 Markdown 链接的 [[ ]] 有几个；读者答了「一并更新」的，Gallery 改不了的几类各一句。
 * links 是读者答的（没问过是 undefined）。many：说的是一批
 */
export function acrossAfterLines(done: { wikis?: number; left?: AcrossLeft }, links: 'update' | 'keep' | undefined, many = false): string[] {
  return [
    ...(done.wikis ? [t('{0} 个 [[ ]] 链接改成了 [名字](路径) 的写法', done.wikis)] : []),
    ...(links === 'update' ? acrossLeftLines(done.left, many) : []),
  ];
}

/** 提示的最后一句：问过「一并更新」的教怎么改回来（跨文件夹的移动没有撤销：拖回原处，再选一并更新），没问过的是 null */
export const acrossUndoSaid = (links: 'update' | 'keep' | undefined): string | null => links === 'update' ? t('移到另一个文件夹的不能撤销：要改回来，把它拖回原处，再选「一并更新」') : null;

/**
 * 移到另一个文件夹的那一问（问法照同一个文件夹里的 askLinks）。服务器分三类链接：它自己的（搬走的那几篇里的）总是按新位置改、不问；别的文档里指向它的，
 * 问「一并更新」才改（asked.count 数的是这些文档，pages 是其中的网页）；Gallery 改不了的（across.left）只说一声。
 * - 有别的文档可以更新：「有 N 篇文档引用了它，要一并更新链接吗？」（只移动文件 / 一并更新），说明是名字，下一行是服务器给的一个例子
 *   （「例如 会议记录.md 里的 ../项目计划.md 会改成 ../../乙库/项目计划.md」，让人看到写进去的是相对路径），再下面一条条：[[ ]] 会转成 Markdown 链接、改不了的几类；
 * - 没有可更新的、只有改不了的：「移到「X」以后，有 N 处链接会断开」，条目一条条说为什么，取消 / 仍然移动（主按钮，答 keep）。
 */
async function askAcross(asked: { count?: number; names?: string[]; more?: boolean; pages?: number; props?: number; propsOnly?: number } & NotWhole, many: boolean, across: AcrossAsk): Promise<'update' | 'keep' | null> {
  const count = asked.count ?? 0;
  const pages = Math.min(asked.pages ?? 0, count);
  const props = Math.min(asked.props ?? 0, count - pages);
  const propsOnly = Math.min(asked.propsOnly ?? 0, props);
  const names = asked.names ?? [];
  const list = (asked.more ?? count > names.length) ? t('{0} 等', names.join(t('、'))) : names.join(t('、'));
  const given = across.left ?? {};
  // 服务器的 left 里没有网页、属性时，按问句里数的补上，不让它们没人提
  const left: AcrossLeft = { ...given, ...(pages && !given.pages ? { pages } : {}), ...(props && !given.props && !given.embeds ? { props } : {}) };
  const lines = acrossLeftLines(left, many);
  const wikis = across.wikis ?? 0;
  const unread = notWholeLines(asked);
  const items = [...(wikis ? [t('{0} 个 [[ ]] 链接会改成 [名字](路径) 的写法：[[ ]] 到不了别的文件夹', wikis)] : []), ...lines, ...unread];
  if (count - pages - propsOnly <= 0) {
    // 没有可更新的：只剩改不了的（别的文档里的网页、属性，加上它自己的 ![[ ]]、图片、跨盘），说一声，问要不要照样移
    const broken = (left.pages ?? 0) + (left.props ?? 0) + (left.embeds ?? 0) + (left.pictures ?? 0) + (left.drives ?? 0) || count;
    const choice = await choose({
      title: t('移到「{0}」以后，有 {1} 处链接会断开', across.where, broken),
      ...(names.length ? { message: list } : {}),
      ...(items.length ? { items } : {}),
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'keep', label: t('仍然移动'), primary: true }],
      cancelId: 'cancel',
    });
    return choice === 'keep' ? 'keep' : null;
  }
  const sample = across.sample;
  const example = sample ? t('例如 {0} 里的 {1} 会改成 {2}', sample.name, sample.before, sample.after) : '';
  const choice = await choose({
    title: many ? t('有 {0} 篇文档引用了它们，要一并更新链接吗？', count - pages) : t('有 {0} 篇文档引用了它，要一并更新链接吗？', count - pages),
    message: example ? `${list}\n${example}` : list,
    ...(items.length ? { items } : {}),
    actions: [{ id: 'keep', label: t('只移动文件') }, { id: 'update', label: t('一并更新'), primary: true }],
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

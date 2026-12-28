import type { IconName } from '../../components/icons';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, type Placement } from '../../components/Popover';
import { folderKey } from '../../state/folders';
import { setExpandedKey } from '../../state/tree';
import { createFolderDoc, keysToPage, newFolderIn, type NewFormat } from '../../workspace/commands';
import { openFolderImport } from '../transfer/TransferDialogs';
import { NestedMenu } from './collectionMenus';
import { startRename } from './RenameInput';
import { t } from '../../../../shared/i18n/index.mjs';
import { pageStem } from '../../../../shared/subpages.mjs';
import type { FolderEntryDoc } from '../../workspace/types';

/**
 * 「新建」菜单（MF-17，分段表 D18、D21；用户 2026-12-11：“建议还是点了 + 号就出现类型的下拉框，然后第一个是 gallery 文档”“支持所有类型的新建，当然 log 的不需要”，
 * 和他 2026-12-05 说的“先无感建 未命名.md，点 ＋ 不弹窗”相反，以这次为准）：文件夹栏头和每个子文件夹行上的 ＋ 弹它，侧栏顶部的「新建文档」、空白页上的「新建文档」弹其中
 * 只放文档类型的那几项（folderKinds）。第一项「新建 Gallery 文档」打开就是焦点行，回车直接建；Esc 关掉不建；上下键、回车在菜单里走（MenuList）。
 * 每次都问是哪一种：不再记着上次建的那种（settings.json 的 newFormat、＋ 上随种类变的提示都没有了）。
 */

/**
 * 「新建其他… ›」（2026-12-17 以前叫「其他格式」）里的几种：一行一种，加一种格式只加这里一行（MF-7 让 JSON 能编辑以后加了 JSON；MF-8 让 YAML 能编辑以后加在它后面），服务器那边加在 src/shared/new-kinds.mjs；
 * tests/unit/new-kinds.mjs 查两边的格式一一对应、次序一样。
 * 同类的挨在一起，组和组之间一条线（line：它前面有线；用户 2026-12-27：“至少也要把表格的挨在一起，json和jsonl什么的挨在一起吧，现在感觉就是乱放”）：表格、数据、文本。
 * 不放普通网页（新建的 .html 就是 Gallery 文档）和 .log
 */
export const OTHER_FORMATS: { format: NewFormat; icon: IconName; label: () => string; tip: () => string; line?: true }[] = [
  // Excel 工作簿：一张空白的 Sheet1（src/formats/xlsx/blank.mjs），图标和侧栏里那一行的一样
  { format: 'xlsx', icon: 'sheets', label: () => t('Excel 工作簿'), tip: () => t('一个 .xlsx 文件，里面一张空白的工作表') },
  { format: 'csv', icon: 'fileTable', label: () => t('表格（CSV）'), tip: () => t('一个 .csv 文件，第一行是表头') },
  // JSON（MF-7）：图标和侧栏里 JSON 文件那一行的一样（SidebarFolder.tsx FORMAT_ICONS）
  { format: 'json', icon: 'fileBracesCorner', label: () => 'JSON', tip: () => t('一个 .json 文件，存结构化的数据'), line: true },
  { format: 'jsonl', icon: 'fileBraces', label: () => 'JSONL', tip: () => t('一个 .jsonl 文件，一行一条 JSON 记录') },
  { format: 'yaml', icon: 'fileSliders', label: () => 'YAML', tip: () => t('一个 .yaml 文件，常用来写配置') },
  { format: 'text', icon: 'fileType', label: () => t('文本（TXT）'), tip: () => t('一个 .txt 纯文本文件'), line: true },
  // LaTeX：一个最小的 .tex（\documentclass{article} 和空的 document 环境，src/shared/new-kinds.mjs LATEX_STARTER），图标和侧栏里那一行的一样
  { format: 'latex', icon: 'fileSigma', label: () => 'LaTeX', tip: () => t('一个 .tex 文件，写好了最简单的文档骨架') },
];

/**
 * 在 dir（""：文件夹的根目录）里建一个 format 的文件：收着的文件夹先展开；Gallery 文档和 Markdown 的光标在大标题上（commands.ts createFolderDoc），
 * 别的格式没有标题：建好、打开以后，侧栏里那一行直接进入改名（用已有的原地改名，只选中扩展名前面的部分）。
 * 工作簿的名字定下以后（Enter、Esc），键盘给它的页面：A1 已经选中，接着打的字就在里面。
 * after（tree-place）：那一行紧排在这一篇（文件 id）下面；null 排在那个文件夹的最后
 */
function make(id: string, dir: string, format: NewFormat, after: string | null, under?: string) {
  if (dir) setExpandedKey(folderKey(id, dir), true);
  void createFolderDoc(id, dir, format, after, under).then(entry => { if (entry) startRename(entry, 'folder', format === 'xlsx' ? () => keysToPage(entry) : null); });
}

/**
 * 菜单里文档类型的几项：Gallery 文档（第一项）、Markdown、「新建其他… ›」（用户 2026-12-17：原来的「其他格式」改名，图标从四个方块换成一页纸里三个点 fileMore，
 * 侧栏顶部的「新建」和每个 ＋ 都是这一项）。after：新文件排在这一篇下面（侧栏头部的「新建」：开着的那一篇，commands.ts newDocPlace）；
 * 不给（＋ 弹的）排在那个文件夹的最后
 */
/** under（新建子页面，pageNewEntries）：一页的文件 id，建进它的同名文件夹 dir（没有时服务器先建：folder/new 的 under） */
export function documentKinds(id: string, dir: string, after: string | null = null, under?: string): MenuEntry[] {
  return [
    { icon: 'page', label: t('新建 Gallery 文档'), tip: t('一个 .html 文件，用 Gallery 打开编辑'), onSelect: () => make(id, dir, 'gallery-html', after, under) },
    { icon: 'fileText', label: t('新建 Markdown'), tip: t('一个 .md 文件'), onSelect: () => make(id, dir, 'markdown', after, under) },
    {
      icon: 'fileMore',
      label: t('新建其他…'),
      submenu: () => <NestedMenu entries={OTHER_FORMATS.flatMap((each): MenuEntry[] => [...(each.line ? [{ kind: 'sep' as const }] : []), { icon: each.icon, label: each.label(), tip: each.tip(), onSelect: () => make(id, dir, each.format, after, under) }])} />,
    },
  ];
}

/**
 * 文件夹栏头和子文件夹行上的 ＋ 的菜单（建在 dir 里，栏的是根目录 ""；新文件排在那个文件夹的最后，tree-place）：文档类型的三项，一条分隔线，新建文件夹（建好那一行直接进入改名）、
 * 导入为 Gallery 文档…（5a-E：导入的文件成为 dir 里的 Gallery 文档；用户 2026-12-17 定的顺序和名字，原来是文档类型、新建文件夹、线、导入）。「···」菜单和右键里不再有这几项，只留对这一行本身的操作
 */
export function folderNewEntries(id: string, dir: string): MenuEntry[] {
  return [
    ...documentKinds(id, dir),
    { kind: 'sep' },
    { icon: 'folderAdd', label: t('新建文件夹'), onSelect: () => { if (dir) setExpandedKey(folderKey(id, dir), true); void newFolderIn(id, dir).then(made => { if (made) startRename(folderKey(id, made), 'folder'); }); } },
    { icon: 'importIn', label: t('导入为 Gallery 文档…'), tip: t('Markdown、Word、PDF 等文件变成这里的 Gallery 文档'), onSelect: () => openFolderImport(id, dir) },
  ];
}

/**
 * 一页（Gallery 文档、Markdown）那一行的 ＋ 的菜单（新建子页面，docs/folders.md「Subpages」，S3）：和文件夹的 ＋ 一样的几项，都建进和这一页同名的文件夹
 * （方案.html 的是 方案/；还没有时服务器先建它：folder/new、mkdir、import 的 under），新的排在那个文件夹的最后，这一页展开、新的打开（Gallery 文档和
 * Markdown 的光标在大标题上，createFolderDoc）。第一项和这一页同类（计划第 7 节第 3 条：Markdown 的一页先是「新建 Markdown」）；从侧栏新建不往这一页里写东西。
 * 分组和文件夹的 ＋ 一样（用户 2026-12-17）：文档类型 / 新建文件夹、导入为 Gallery 文档…
 */
export function pageNewEntries(id: string, page: FolderEntryDoc): MenuEntry[] {
  const parent = page.path.includes('/') ? page.path.slice(0, page.path.lastIndexOf('/')) : '';
  const stem = pageStem(page.name, page.format) ?? page.name;
  const dir = page.kids?.dir ?? (parent ? `${parent}/${stem}` : stem);
  const kinds = documentKinds(id, dir, null, page.id);
  if (page.format === 'markdown') [kinds[0], kinds[1]] = [kinds[1], kinds[0]];
  return [
    ...kinds,
    { kind: 'sep' },
    { icon: 'folderAdd', label: t('新建文件夹'), onSelect: () => { setExpandedKey(folderKey(id, dir), true); void newFolderIn(id, dir, page.id).then(made => { if (made) startRename(folderKey(id, made), 'folder'); }); } },
    { icon: 'importIn', label: t('导入为 Gallery 文档…'), tip: t('Markdown、Word、PDF 等文件变成这一页的子页面'), onSelect: () => openFolderImport(id, dir, page.id) },
  ];
}

/** 打开「新建」菜单：第一项一开始就是焦点行（回车直接建）；ownerKey：再点同一个按钮关上它，打开它的那一行悬停的样子留着 */
export function openNewMenu(anchor: HTMLElement, entries: MenuEntry[], { ownerKey, placement }: { ownerKey: string; placement: Placement }) {
  openMenu(anchor, entries, { ownerKey, placement, first: true });
}

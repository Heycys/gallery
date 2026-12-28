import type { IconName } from '../../components/icons';
import type { MenuEntry } from '../../components/Menu';
import { convertFolderDoc, type ConvertFormat } from '../../workspace/commands';
import { NestedMenu, type WithDoc } from './collectionMenus';
import { conversionTargets } from '../../../../shared/conversions.mjs';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 「转换为 ›」（MF-18a，docs/folders.md「Converting」；用户：“三个点按钮里面有一个转换为选项，支持一些常见格式的互相转换”）：侧栏文档那一行的「···」和右键、
 * 顶栏的「···」里的一项，子菜单只列这种文档能转成的格式（src/shared/conversions.mjs：Gallery 文档、Markdown、文本两两互转；MF-18b：CSV 和 Excel 工作簿、CSV 和 JSONL、JSON 和 YAML 互转，
 * 只在同一组里转）。只能看的文档（旧版 Gallery 文档、普通网页、超过 2 MB 的、页面说只读的）不给这一项：调用的人先判断；文件本身读不通
 * （JSON 有语法错、JSONL 有坏行、工作簿设了密码……）的，服务器点了才说原因，这一项不灰掉：侧栏不读文件，不知道
 */
const TARGETS: Record<ConvertFormat, { icon: IconName; label: () => string; tip: () => string }> = {
  'gallery-html': { icon: 'page', label: () => t('Gallery 文档'), tip: () => t('一个 .html 文件，用 Gallery 打开编辑') },
  markdown: { icon: 'fileText', label: () => 'Markdown', tip: () => t('一个 .md 文件') },
  text: { icon: 'fileType', label: () => t('文本（TXT）'), tip: () => t('一个 .txt 纯文本文件') },
  // 数据和配置文件（MF-18b）：图标、说法和新建菜单「新建其他…」里的一样
  csv: { icon: 'fileTable', label: () => t('表格（CSV）'), tip: () => t('一个 .csv 文件，第一行是表头') },
  xlsx: { icon: 'sheets', label: () => t('Excel 工作簿'), tip: () => t('一个 .xlsx 文件，Excel 能直接打开') },
  jsonl: { icon: 'fileBraces', label: () => 'JSONL', tip: () => t('一个 .jsonl 文件，一行一条 JSON 记录') },
  json: { icon: 'fileBracesCorner', label: () => 'JSON', tip: () => t('一个 .json 文件，存结构化的数据') },
  yaml: { icon: 'fileSliders', label: () => 'YAML', tip: () => t('一个 .yaml 文件，常用来写配置') },
};

/** format 这种文档能转成的格式（没有的：空） */
export const convertTargets = (format: string | undefined): ConvertFormat[] => (format ? (conversionTargets(format) as ConvertFormat[]).filter(to => to in TARGETS) : []);

/**
 * 文件夹 id 里的文档 doc（format 格式，name 是它的文件名）的「转换为 ›」；没有能转成的格式时 null。large：文件超过 2 MB，或不是 UTF-8、页面说只能看：
 * 只剩 CSV 转 Excel（它读得了 20 MB、别的编码），别的都不给
 */
export function convertEntry(id: string, doc: string | WithDoc, format: string | undefined, name: string, large = false, label = t('转换为@file')): MenuEntry | null {
  const targets = convertTargets(format).filter(to => !large || to === 'xlsx');
  if (!targets.length) return null;
  const use: WithDoc = typeof doc === 'string' ? act => act(doc) : doc;
  return {
    icon: 'swap',
    label,
    submenu: () => <NestedMenu entries={targets.map((to): MenuEntry => ({ icon: TARGETS[to].icon, label: TARGETS[to].label(), tip: TARGETS[to].tip(), onSelect: () => use(one => void convertFolderDoc(id, one, to, name)) }))} />,
  };
}

import { ICONS, type IconName } from './icons';
import { folderPictureUrl } from '../../../shared/media.mjs';
import { projectBase } from '../../../shared/workspace-address.mjs';
import { useThemedIcon } from '../state/iconTheme';

/** 图标：外层 span 用 display: contents，SVG 在布局上等同于父元素的直接子元素 */
export function Icon({ name }: { name: IconName }) {
  return <span className="ic" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />;
}

/**
 * 页面图标（文档标题上方的 .doc-icon）：服务器按值给一张图（/__gallery/edit/icon，表情是 Twemoji），地址只随值变；
 * 表情和图标永久缓存，刷新时直接从缓存画出来，不先空一下（文档自己的图片另有地址：pictureIconUrl）；
 * “图标”页签的图标（MingCute / Tabler）用它的形状做遮罩，颜色跟着工作台的浅色 / 深色（base.css）。没有图标就用默认图标。
 */
export function PageIcon({ icon, fallback = 'page' }: { icon?: string | null; fallback?: IconName }) {
  if (!icon) return <Icon name={fallback} />;
  // data: 地址的图标（扩展的条目可以给这样的）：直接显示（img 里的 SVG 不跑脚本）
  if (icon.startsWith('data:image/')) return <img className="page-icon site-icon" src={icon} alt="" draggable={false} />;
  const src = `/__gallery/edit/icon?${new URLSearchParams({ value: icon })}`;
  if (icon.startsWith('/icons/')) return <span className="glyph-icon" data-icon={icon} style={{ WebkitMaskImage: `url("${src}")`, maskImage: `url("${src}")` }} />;
  return <img className="page-icon" src={src} alt="" draggable={false} />;
}

/**
 * 图片图标（值是 assets/…）的地址，不是图片时 null。图片是那一篇文档的，只有值找不到它：Gallery 文档的在它旁边（文件夹的媒体路由，按它写在页眉里的相对地址），
 * 别的文档的在文件夹的状态目录（图标路由）。侧栏的行、标签页和浏览器标签页的小图标都照这一个。folder 是 projectBase 认的那个 id，file 是文件 id
 */
export function pictureIconUrl(icon: string | null | undefined, { folder, file, format }: { folder?: string | null; file?: string | null; format?: string | null }) {
  if (!icon?.startsWith('assets/') || !folder) return null;
  if (format !== 'gallery-html') return `${projectBase(folder)}/__gallery/folder/icon?value=${encodeURIComponent(icon)}`;
  return file ? `${projectBase(folder)}${folderPictureUrl(file, icon)}` : null;
}

/** 路径 rel（a/b/c.md）的上一级文件夹的名字（b；在最上一层：''），主题里写成「父文件夹/名字」的键按它认 */
export const parentName = (rel?: string | null) => (rel ?? '').split('/').slice(-2, -1)[0] ?? '';

/**
 * 文件和文件夹的图标（侧栏的行、标签页）：自己设了图标的（icon）用它；没有就用当前文件图标主题里的（设置 › 组件列表 › 文件图标，
 * state/iconTheme.ts）；主题里也没有（或用的是 Gallery 原生）就用 Gallery 自己的 fallback。主题的图标是一张图（img），从不把 SVG 放进页面
 */
export function FileIcon({ icon, fallback, file }: { icon?: string | null; fallback: IconName; file: { name: string; folder?: boolean; open?: boolean; parent?: string } }) {
  const themed = useThemedIcon(icon ? null : file);
  if (icon) return <PageIcon icon={icon} fallback={fallback} />;
  if (themed) return <img className="theme-icon" src={themed} alt="" draggable={false} />;
  return <Icon name={fallback} />;
}

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/icons';
import type { MenuEntry } from '../../components/Menu';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import type { DataBar, DataTool } from '../../session/protocol';
import { command, sessionStore } from '../../session/sessionStore';
import { paneFrame } from '../../session/frames';
import type { Report } from '../../workspace/types';
import { workspaceStore } from '../../workspace/store';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 本地文件夹里的 CSV、JSONL（docs/folders.md「CSV and JSONL」）：查看器把它的工具交给顶栏（用户 2026-12-06：「第一行的功能按钮放到顶栏里面」，
 * 表格直接顶到最上面）。页面在会话里说（protocol.ts DataBar）：JSONL 的两个视图「记录」「表格」是两个带字的小按钮，搜索、筛选、排序、文件格式是图标按钮
 * （和顶栏别的按钮一样扁平，悬停灰底；开着的筛选、排序、搜索是蓝色，查找条、搜索卡片开着时也是：用户 2026-12-16；它在页面里开的菜单、卡片开着时是灰底，
 * 和「更多」开着时一样，这时不出提示）。点一个就发 data-tool，带上按钮在 iframe 里的位置：菜单和卡片在页面里、
 * 框顶它的下面开（和「添加自定义块」一样）；开着时再点一下，页面把它关上。按下不抢焦点：焦点在页面里时还在页面里，键盘照常。
 * 页面说点不了的（disabled：JSONL 的「记录」里，表格才有的筛选、排序、表格设置）照样在原处，淡下去、按不动，提示的第二行说为什么（why）：
 * 换视图时顶栏的按钮不左右挪（用户 2026-12-16）。JSON 的「树」「文本」（MF-7）页面照旧说，这里不画（DataTools）
 */

/** 页面说的图标名 → 工作台的图标（shared/ui-icons.mjs 里同一套） */
const ICON_OF: Record<string, IconName> = { search: 'search', filter: 'filter', sort: 'sort', sliders: 'sliders', listRows: 'listRows', table: 'table', width: 'previewWidth', warn: 'warn', outline: 'outline', font: 'textFormat', follow: 'download', tree: 'outline', code: 'fileCode', reload: 'restore', pick: 'pick' };

/** 按钮在显示着的那个 iframe 里的位置（顶栏在框的上面：top、bottom 是负的） */
function anchorOf(button: HTMLElement) {
  const frame = paneFrame()?.getBoundingClientRect();
  const box = button.getBoundingClientRect();
  return frame ? { left: box.left - frame.left, right: box.right - frame.left, top: box.top - frame.top, bottom: box.bottom - frame.top } : null;
}
const press = (tool: string, button: HTMLElement) => void command('data-tool', { tool, anchor: anchorOf(button) });

/**
 * 页面给的这一段，按显示着的视图记下来（键是标签的键：文档 slug，源码视图带 ?view=）：换视图、换标签时新的一页还在载入，
 * 顶栏先照上次的样子画（没有记下的，源码视图照每个文本页都有的查找、显示画：predictedBar），按钮不跟着消失再出现（用户 2026-12-16）
 */
const shownBars = new Map<string, DataBar>();
const BARS_KEPT = 40;
export function rememberBar(key: string, bar: DataBar) {
  shownBars.delete(key);
  shownBars.set(key, bar);
  if (shownBars.size > BARS_KEPT) shownBars.delete(shownBars.keys().next().value!);
}
export const rememberedBar = (key: string) => shownBars.get(key) ?? null;
/** 源码视图的文本页没连上时先画的：每个文本页的头两个都是查找、显示（text-view/index.mjs barOf：“so the first two never move”） */
export const predictedBar = (): DataBar => ({ views: [], tools: [{ id: 'search', label: t('查找'), icon: 'search' }, { id: 'view', label: t('显示'), icon: 'font' }], facts: [] });
const keepFocus = (event: ReactMouseEvent) => event.preventDefault();

/**
 * later：这一段是先画的（记下的、预测的，页面还没连上，上面 rememberBar）时，按下去等显示着的那一页连上再交给它（later 回 true），等不到就不做；
 * 不然会发给正要离开的那一页
 */
function ToolButton({ tool, later }: { tool: DataTool; later?: () => Promise<boolean> }) {
  const off = tool.disabled === true;
  return (
    <button
      className={cls('icon-btn', 'tb-data-tool', tool.on && 'on', tool.open && 'menu-open', tool.badge && 'has-badge', off && 'off')}
      data-tool={tool.id}
      data-tip={tool.open ? undefined : tool.label}
      data-sub={off ? tool.why : undefined}
      aria-label={tool.label}
      aria-pressed={tool.on ? true : undefined}
      aria-expanded={tool.open ? true : undefined}
      aria-disabled={off || undefined}
      onMouseDown={keepFocus}
      onClick={event => {
        if (off) return;
        const button = event.currentTarget;
        if (later) void later().then(ok => { if (ok && button.isConnected) press(tool.id, button); });
        else press(tool.id, button);
      }}
    >
      <Icon name={ICON_OF[tool.icon] ?? 'search'} />
      {tool.badge && <span className="tb-data-badge">{tool.badge}</span>}
    </button>
  );
}

/**
 * 顶栏右边的那一段：视图（JSONL），一条竖线，工具（`label`：这一段的名字，数据文件说「数据」，普通网页说「预览」）；页面一样都没给（纯文本页的问题页）时什么都不画。
 * extra：工作台自己的「源码 ×」（源码视图里才有，SourceFace.tsx SourceChip），紧跟在页面的视图后面，和它们一组
 */
export function DataTools({ bar, label, extra, later }: { bar: DataBar; label?: string; extra?: ReactNode; later?: () => Promise<boolean> }) {
  // JSON 的「树」「文本」不在这里（用户 2026-12-16：树是它的文档视图，文本是源码视图，从「更多 › 切换为源码视图」进去，顶栏的「源码 ×」出来：Topbar.tsx）
  const views = bar.views.some(view => view.id === 'tree') ? bar.views.filter(view => view.id !== 'tree' && view.id !== 'text') : bar.views;
  if (!views.length && !bar.tools.length && !extra) return null;
  return (
    <div className="tb-data" role="toolbar" aria-label={label ?? t('数据')}>
      {views.length > 0 && (
        <div className="tb-data-views" role="tablist">
          {views.map(view => (
            <button
              key={view.id}
              className={cls('tb-data-view', view.on && 'on')}
              role="tab"
              aria-label={view.label}
              aria-selected={Boolean(view.on)}
              data-tool={view.id}
              onMouseDown={keepFocus}
              onClick={event => {
                const button = event.currentTarget;
                if (later) void later().then(ok => { if (ok && button.isConnected) press(view.id, button); });
                else press(view.id, button);
              }}
            >
              <Icon name={ICON_OF[view.icon] ?? 'table'} />
              <span className="tb-view-label">{view.label}</span>
            </button>
          ))}
        </div>
      )}
      {extra}
      {(views.length > 0 || (extra && bar.tools.length > 0)) && <span className="tb-data-split" />}
      {bar.tools.map(tool => <ToolButton key={tool.id} tool={tool} later={later} />)}
    </div>
  );
}

/**
 * 收进「···」的工具（分屏时这一栏的顶栏窄到放不下：Topbar.tsx useToolFold）：一个工具一行，图标、名字和顶栏上的一样，点不了的灰着、提示说为什么，
 * 带数目的（普通网页的报错）数目在右边；点了照在顶栏上点一样发 data-tool，位置是「···」（菜单、卡片开在它下面）。later 同 DataTools
 */
export function foldedToolEntries(bar: DataBar | null, anchor: HTMLElement, later?: () => Promise<boolean>): MenuEntry[] {
  if (!bar?.tools.length) return [];
  return bar.tools.map((tool): MenuEntry => ({
    icon: ICON_OF[tool.icon] ?? 'search',
    label: tool.label,
    ...(tool.badge ? { kbd: tool.badge } : {}),
    ...(tool.disabled ? { disabled: true, tip: tool.why } : {}),
    onSelect: () => {
      if (later) void later().then(ok => { if (ok && anchor.isConnected) press(tool.id, anchor); });
      else press(tool.id, anchor);
    },
  }));
}

/** 「更多」菜单底部的统计：行数、大小、格式、编码（页面说的，跟着它变） */
export function DataFacts() {
  const facts = useStore(sessionStore, s => s.bar?.facts ?? null);
  if (!facts?.length) return null;
  return <div className="tb-data-facts">{facts.map((line, at) => <div key={at}>{line}</div>)}</div>;
}

/**
 * 顶栏左边文件名前面那一级（用户 2026-12-06：「编辑区顶部栏，应该是 数据 / 服务日志.jsonl」）：文件所在文件夹的名字，在根目录就是这一栏的名字；
 * 这次只用在 CSV、Excel 工作簿（xlsx）、JSONL、旧版 Gallery 文档和纯文本（MF-1：.txt、.log、JSON、YAML，标题也是文件名；代码文件、LaTeX 的源文件也是）；Markdown 和普通网页的顶栏照旧是标题
 */
export function dataFolderOf(report: Report | undefined): { name: string; dir: string } | null {
  if (report?.kind !== 'folder' || !['csv', 'xlsx', 'jsonl', 'gallery-legacy', 'text', 'json', 'yaml', 'latex', 'code'].includes(report.format ?? '') || !report.workspace) return null;
  const rel = report.rel ?? '';
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  if (dir) return { name: dir.slice(dir.lastIndexOf('/') + 1), dir };
  const ws = workspaceStore.get();
  const column = ws.meta.groups.find(group => group.folder === report.workspace);
  return { name: column?.title || ws.folders[report.workspace]?.name || '', dir: '' };
}

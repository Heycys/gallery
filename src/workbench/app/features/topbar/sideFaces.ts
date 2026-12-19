import { t } from '../../../../shared/i18n/index.mjs';
import { sessionStore } from '../../session/panes';
import { facesOf, navStore } from '../../state/navigation';
import { sideFaces, splitStore } from '../../state/split';
import { openToSide, toSide } from '../../state/splitNav';
import { identityOf, tabsStore, type TabFace, type TabTarget } from '../../state/tabs';

/**
 * 同一个文件的另一种视图开到旁边（分屏 SV6，docs/workbench.md「Split view, one file twice」）：焦点栏显示着的文档的「在右侧打开源码」
 * （文档视图时；CSV、JSONL 的 raw 也叫源码，以前叫原文：用户 2026-12-16 统一叫源码视图），「在右侧打开文档视图」「在右侧打开表格」（源码视图时）；另一栏在左边时说「在左侧打开…」。
 * 标签的右键菜单（TabBar.tsx，焦点栏的那个标签）和顶栏的「更多」（Topbar.tsx）都用这一份。桌面版、浏览器版一样（浏览器版从用户 2026-12-17 第 45 条起）；
 * 窗口有多个标签、两栏已经是它的两种视图、它没有别的视图、Markdown 的原文降级页（A6：文档页就是原文）时没有
 */
export function sideFaceEntries(target: TabTarget | null = navStore.get().current) {
  if (tabsStore.get().tabs.length !== 1 || target?.kind !== 'document' || sessionStore.get().bar?.fallback) return [];
  const shown = navStore.get().current;
  if (!shown || identityOf(shown) !== identityOf(target) || (shown.kind === 'document' && (shown.face ?? null) !== (target.face ?? null))) return [];
  const { other } = splitStore.get();
  if (other && identityOf(other.target) === identityOf(target)) return [];
  const left = toSide() === 'left';
  // 菜单上的字：开到旁边的是哪一种视图（table：CSV、JSONL 的文档视图叫表格）；一行写完（src/cli/ui-commands.mjs 照 label 那一行读菜单的字）
  const table = target.face === 'raw';
  return sideFaces(target, facesOf(target.slug)).map((face: TabFace | null) => ({
    icon: 'splitRight' as const,
    label: face ? (left ? t('在左侧打开源码') : t('在右侧打开源码')) : table ? (left ? t('在左侧打开表格') : t('在右侧打开表格')) : left ? t('在左侧打开文档视图') : t('在右侧打开文档视图'),
    onSelect: () => void openToSide({ kind: 'document', slug: target.slug, ...(face ? { face } : {}) }),
  }));
}

import { t } from '../../../../shared/i18n/index.mjs';
import { useStore, type Store } from '../../lib/store';
import { sessionStore, type SessionState } from '../../session/sessionStore';
import { paneStore } from '../../session/panes';

/**
 * 文档视图的页面报过的标题（按文档）。源码视图的页面不报标题（text-view/index.mjs：顶栏留着文档自己的），超过 20 MB 的报它的文件名（stream.mjs），
 * 换视图时离开的那一页先摘下、新的一页画好才连上，中间有几百毫秒谁也不说话。所以顶栏和浏览器标签在这些时候都接着用文档视图报过的这一个：
 * 换视图时名字不变（视觉检查 2026-12-16：以前进源码视图 0.1–0.35 秒后「周会笔记」换成列表里的「笔记」、「服务日志.jsonl」换成「服务日志」，
 * 「已保存」跟着挪；回来时又换回去）。没见过它的文档视图（从地址直接进的源码视图）用列表里的
 */
const viewTitles = new Map<string, string>();
const TITLES_KEPT = 200;
const said = (s: SessionState) => (typeof s.title === 'string' ? s.title || t('未命名文档') : undefined);
const heard = (s: SessionState) => {
  const title = said(s);
  if (!s.connected || !s.slug || s.bar?.face || title === undefined || viewTitles.get(s.slug) === title) return;
  viewTitles.delete(s.slug);
  viewTitles.set(s.slug, title);
  if (viewTitles.size > TITLES_KEPT) viewTitles.delete(viewTitles.keys().next().value!);
};
// 两栏各听各的（分屏时每栏一条顶栏，第 88 条：另一栏的顶栏也照它的文档视图报过的标题）
for (const store of [sessionStore, paneStore('a'), paneStore('b')]) store.subscribe(() => heard(store.get()));

/**
 * 当前打开的报告在报告页里改了标题（还没保存）时，侧栏和面包屑先显示报告页上报的标题；标题删空了就是「未命名文档」（页面没有标题时报告页报 null，用列表里的）。
 * 它的文档视图的页面没连着（显示着的是源码视图：页面的 bar 说 face；换视图、换文档的中间还没连上）时，是它的文档视图报过的那一个（上面 viewTitles）
 */
export const useSessionTitle = (slug: string | null, store: Store<SessionState> = sessionStore) =>
  useStore(store, s => (!slug ? undefined : s.slug === slug && s.connected && !s.bar?.face ? said(s) : viewTitles.get(slug)));

/**
 * 同样，报告页上的页面图标（换了、去掉了，还没写进 report.json 时）：null 是没有图标，undefined 是不知道（用列表里的）。
 * store：读哪一栏的会话（分屏时每栏一条顶栏，features/topbar/barPane.ts）；不给是焦点栏的
 */
export const useSessionIcon = (slug: string | null, store: Store<SessionState> = sessionStore) =>
  useStore(store, s => (slug && s.slug === slug && s.connected && s.icon !== undefined ? s.icon : undefined));

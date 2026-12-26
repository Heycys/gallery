import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, PageIcon } from '../../components/Icon';
import { closePopover } from '../../components/Popover';
import { useDimFadesOut } from '../../lib/afterimage';
import { pushLayer } from '../../lib/layers';
import { holdFocus } from '../../lib/modalFocus';
import { createStore, useStore } from '../../lib/store';
import { clamp, cls } from '../../lib/util';
import { paneFrame } from '../../session/frames';
import { can } from '../../session/sessionStore';
import { bindPane, focusedPane, paneState, waitForPane } from '../../session/panes';
import { openCustomPage, openReport } from '../../state/navigation';
import { toSide } from '../../state/splitNav';
import { recentlyLeft } from '../../state/recall';
import { restOnEntry } from '../../state/ahead';
import { clickIntent, middleOpens } from '../../state/tabOpen';
import { keyEntry, tabsStore, type OpenIntent } from '../../state/tabs';
import { treeStore } from '../../state/tree';
import * as api from '../../workspace/api';
import { learnFolderDocs, pageOf, pageTitle, reportTitle, workspaceStore } from '../../workspace/store';
import { splitName } from '../sidebar/SidebarFolder';
import { iconOfFile } from '../preview/kinds';
import { openEntryFile, registerNamed } from '../sidebar/SidebarAllFiles';
import './search.css';
import { t } from '../../../../shared/i18n/index.mjs';

/**
 * 搜索面板的两种开法（A8 快速打开，docs/folders.md「Quick open」）：all 是 Ctrl/⌘+K 的搜索（顶上一段「文件」按文件名和路径找，下面是文档的标题和正文），
 * files 是桌面版的 Ctrl/⌘+P，只列文件（没有字时列最近打开的）。opening：选中的在哪里打开，当前标签（replace），或新标签（new：桌面版的
 * Ctrl/⌘+T，desktop.ts），或在右侧（side：桌面菜单「视图 › 向右分屏…」、Ctrl/⌘+Shift+\，分屏 SV5：选中的开在分屏的另一栏；
 * 选中时按着 Alt（Alt+Enter、Alt+点击）也是在右侧）；开着的时候又按别的开法，换成那一种
 */
type SearchMode = 'all' | 'files';
interface Opened { mode: SearchMode; opening: OpenIntent }
const searchStore = createStore<Opened | null>(null);
const show = (mode: SearchMode, opening: OpenIntent) => { closePopover(); searchStore.set({ mode, opening }); };
export const openSearch = () => show('all', 'replace');
/** 桌面版的 Ctrl/⌘+P：快速打开，只列文件，Enter 在当前标签打开（Mod+Enter 新标签） */
export const openQuickOpen = () => show('files', 'replace');
/** 桌面版的 Ctrl/⌘+T：同一个快速打开，选中的开在新标签里（已经开着的换过去） */
export const openQuickOpenInNewTab = () => show('files', 'new');
/** 桌面菜单「视图 › 向右分屏…」（Ctrl/⌘+Shift+\）：同一个快速打开，选中的开在右侧（没分屏时开出第二栏，分屏时开在不是焦点的那一栏） */
export const openQuickOpenToSide = () => show('files', 'side');
export const closeSearch = () => searchStore.set(null);
export const toggleSearch = () => (searchStore.get() ? closeSearch() : openSearch());
export const toggleQuickOpen = () => (searchStore.get()?.mode === 'files' ? closeSearch() : openQuickOpen());

export function SearchModal() {
  const open = useStore(searchStore);
  if (!open) return null;
  return createPortal(<SearchPanel key={open.mode} mode={open.mode} opening={open.opening} />, document.body);
}

/**
 * 一行结果：一份文档（带它第一处正文片段），或它下面的又一处片段；或一个自定义页（page：只按标题找到，它的内容不进搜索）；
 * 或一个文件（file：按文件名和路径找到的，A8）。head：它是一组的第一行，这一组的名字
 */
interface FileEntry { slug?: string; folder: string; path: string; name: string; format?: string }
interface Entry { slug: string; hit?: api.SearchHit; more?: boolean; page?: boolean; file?: FileEntry; head?: string }

/** 「全部文件」开着的文件夹（state/tree.ts scopes）：它们磁盘上没登记的文件也按名字找 */
const allFolders = () => Object.keys(treeStore.get().scopes).filter(id => workspaceStore.get().folders[id]);

/** 快速打开列出的文件最多几行：搜索（Ctrl/⌘+K）里只列最好的几个，快速打开里列全（服务器最多答 50 个） */
const FILES_IN_SEARCH = 5;
// 正文找到的最多列几篇（服务也只答这么多：src/workbench/service.mjs search）
const DOCS_MOST = 50;
// 还在往下找（looking）时列出来的不动位置，新找到的接在后面
const grown = (shown: api.SearchResult[], results: api.SearchResult[]) => {
  const now = new Map(results.map(result => [result.slug, result]));
  const kept = shown.map(result => now.get(result.slug) ?? result);
  for (const { slug } of shown) now.delete(slug);
  return [...kept, ...now.values()];
};
/** 最近打开的：开着的标签和离开过的页，没有字时列它们，找到的里面它们排前面 */
const RECENT_MOST = 12;
/** 文件名的回答说还有文件夹没读完（pending）时，先每过一秒再问一次，问这么多次（0.5.2 文件树 2.1）；之后每 NAMES_LATER 毫秒问一次，直到读完、字变了或者面板关上 */
const NAMES_ASKED_AGAIN = 10;
const NAMES_LATER = 5000;

const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();

/** text 里的 words（不分大小写）标出来（search.css：黄底） */
function marked(text: string, words: string): ReactNode {
  if (!words) return text;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = lower.indexOf(words); at >= 0 && words; at = lower.indexOf(words, at + words.length)) {
    parts.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + words.length)}</mark>);
    from = at + words.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/** text 里的每个 word（不分大小写）标出来：文件名里用，几个词各标各的 */
function markedWords(text: string, words: string[]): ReactNode {
  const lower = text.toLowerCase();
  const spans: Array<[number, number]> = [];
  for (const word of words) for (let at = lower.indexOf(word); at >= 0 && word; at = lower.indexOf(word, at + word.length)) spans.push([at, at + word.length]);
  if (!spans.length) return text;
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const parts: ReactNode[] = [];
  let from = 0;
  for (const [start, end] of spans) {
    if (start < from) continue;
    parts.push(text.slice(from, start), <mark key={start}>{text.slice(start, end)}</mark>);
    from = end;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

const snippet = (hit: api.SearchHit) => <>{hit.text.slice(0, hit.start)}<mark>{hit.text.slice(hit.start, hit.end)}</mark>{hit.text.slice(hit.end)}</>;

/** 打开文档并请报告页把这处正文滚到眼前、标黄（reveal）：它去这处，不回到读者上次离开它的地方（fresh） */
async function openAt(slug: string, hit: api.SearchHit, words: string, intent: OpenIntent = 'replace') {
  if (!(await openReport(slug, { fresh: true, intent }))) return;
  const here = focusedPane(); // 打开它的那一栏（SV8：等它连上时读者点进了分屏的另一栏，定位的还是这一栏）
  if (!(await waitForPane(here, s => s.slug === slug && s.connected, 8000)) || !can('reveal', paneState(here))) return;
  await bindPane(here).command('reveal', { text: words, before: hit.before, index: hit.index });
}

/** 正文找到的一篇：还没有文件 id 的（docs/folders.md「Files used」，搜索里列出它不登记）先按路径登记，再照平常的打开 */
type Found = NonNullable<api.SearchResult['doc']>;
async function openFound(doc: Found | undefined, slug: string, hit: api.SearchHit | undefined, words: string, intent: OpenIntent) {
  if (doc && doc.id === undefined) {
    const known = await registerNamed(doc.folder, doc.path, false);
    if (!known) return;
    slug = `~${doc.folder}/${known.id}`;
  }
  if (hit) await openAt(slug, hit, words, intent);
  else await openReport(slug, { intent });
}

/** 打开一个文件：登记过的按它的条目（侧栏的一行一样），没登记的按路径（A3 的 locate，信息页）；intent：在哪个标签里（state/tabs.ts） */
const openFile = (file: FileEntry, intent: OpenIntent) => {
  if (file.slug) void openReport(file.slug, { intent });
  else void openEntryFile(file.folder, { path: file.path, format: file.format }, intent);
};

/**
 * 搜索文档：文件夹里的文档的标题和正文由服务搜（GET search，输入停 120ms 后，docs/folders.md「Search」），
 * 每份文档带出它前几处正文的片段，选中片段打开文档并定位到那里。标题里有这些字的自定义页列在最前（只按标题：
 * 自定义页是工作区的看板，它的内容不进搜索），没输入时不列（它们在侧栏头部）。
 * 列表一停才变一次：新的字的回答还没来时照旧列着上一次的回答（字照现在的字加粗），
 * 回答来了才换上；没有「正在搜索正文…」那一行。等过 0.3 秒还没回答，搜索框右端才出一句灰字「正在搜索…」（不占列表的地方），
 * 「没有找到结果」只在回答来了以后说。列表在等回答时 aria-busy。
 * 文件夹的索引在后台读，回答说还有几篇没读（pending），或者有文件夹第一遍还没读完（scanning，C1）时过一秒再问，搜索框右端灰字「结果不完整，正在读取本地文件夹…」；
 * 文件名那一段说哪个文件夹还没读完（roots，0.5.2 文件树 2.1：没及时回答，或者第一遍、文件名的遍历还在走）时，同一个位置说「“文件夹” 还在读取，结果可能不全」，
 * 先每过一秒自动再问一次（十次），之后每五秒一次，直到读完；
 * 很大的文件夹里还在往下找（looking）时先列出找到的，过 0.3 秒再问，同一个位置说「正在搜索…」，后找到的接在后面，列出来的不动；
 * 读完了、但有文件夹没读全（partial，①：没有权限、读不出来）时不再问，列表下面一行灰字「有的文件夹没有读全，那里的文件可能搜不到」；
 * 那里还说有几个文件只按名字找过、为什么（cloud 只在云端，room 文字太多，named 写不进磁盘），和列不完的（more）；
 * 侧栏还没读到的那一篇先放进 reports，第二行是文件夹的名字和它所在的子文件夹。
 * 是一个对话框（role dialog、aria-modal）：焦点在搜索框里，Tab 不走到后面去，关上时焦点回到打开前的地方（lib/modalFocus.ts）；
 * 列表是 listbox，选中的一行是搜索框的 aria-activedescendant。
 */
function SearchPanel({ mode, opening }: Opened) {
  const ws = useStore(workspaceStore);
  const [q, setQ] = useState('');
  const [active, setActive] = useState<number | null>(null); // 读者走到、指到的那一行；null：还没挑
  const [found, setFound] = useState<(Omit<api.SearchAnswer, 'pending'> & { words: string; pending?: boolean; failed?: boolean }) | null>(null);
  const [by] = useState(() => Math.random().toString(36).slice(2)); // 问搜索的是这个面板：又问了别的字，服务就不再找上一次的
  const [named, setNamed] = useState<{ words: string; results: api.NameResult[]; pending?: boolean; cut?: boolean; partial?: boolean; roots?: api.NameRoot[]; failed?: boolean } | null>(null);
  const [retryText, setRetryText] = useState(0);
  const [retryNames, setRetryNames] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const files = mode === 'files';

  useEffect(() => pushLayer(closeSearch), []);
  // 关上时焦点还给打开前拿着它的那个；那是某一栏的页面时，还给现在的焦点栏的页面（分屏 SV5：在右侧打开的选中以后，焦点已经到了另一栏，
  // 还给原来那一栏的页面会把焦点栏又换回去）
  useEffect(() => {
    const root = panel.current;
    if (!root) return;
    const before = document.activeElement;
    return holdFocus(root, { first: () => input.current, back: () => (before instanceof HTMLIFrameElement && before.classList.contains('report-frame') ? paneFrame() ?? before : before) });
  }, []);
  useDimFadesOut(overlay);

  const words = tidy(q).toLowerCase();
  useEffect(() => {
    if (files || !words) { setFound(null); return; }
    let live = true;
    let timer = setTimeout(function ask() {
      api.search(words, by).then(({ results, pending = 0, scanning = false, ...said }) => {
        if (!live) return;
        // 本地文件夹里的文档：侧栏可能还没读到它那一层，先放进 reports（打开、标题、图标都和别的文档一样走）
        for (const { doc } of results) if (doc?.id !== undefined) learnFolderDocs(doc.folder, null, [doc]);
        const incomplete = pending > 0 || scanning;
        setFound(before => ({ words, results: before?.looking && before.words === words ? grown(before.results, results) : results, pending: incomplete, ...said }));
        // 本地文件夹还有文档没读进搜索（后台在读，docs/folders.md「Search」）：过一秒再问一次，读到的接着列出来；还在往下找的，过 0.3 秒
        if (incomplete || said.looking) timer = setTimeout(ask, said.looking ? 300 : 1000);
      }, () => { if (live) setFound({ words, results: [], failed: true }); });
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [words, files, retryText, by]);

  // 文件：按文件名和路径找（GET names，只读名字、不等索引，docs/folders.md「Quick open」）。快速打开里输入就问（不等 120ms），搜索里和正文一起等；
  // 回答说有文件夹还没读完（pending：登记表还没读好、第一遍或文件名的遍历还在走、没及时回答）时过一秒再问一次，问过 NAMES_ASKED_AGAIN 次以后每 NAMES_LATER 毫秒一次
  // （一个不回答的盘不至于让面板每秒问一次，一个很大的文件夹读完了提示也会消失）。
  // 「全部文件」开着的文件夹，磁盘上没登记的文件也找（all）；打开面板时先让它们把遍历做好
  const scopes = useMemo(() => allFolders(), []);
  // previews：「文档」模式也按名字找图片、PDF、音视频（媒体查看 D2：只读名字），打开面板时每个文件夹先把遍历做好
  useEffect(() => { void api.names('', scopes, { previews: true }).catch(() => {}); }, [scopes]);
  useEffect(() => {
    if (!words) { setNamed(null); return; }
    let live = true;
    let asked = 0;
    let timer = setTimeout(function ask() {
      api.names(words, scopes, { previews: true }).then(({ results, pending, cut, partial, roots }) => {
        if (!live) return;
        for (const result of results) if (result.doc) learnFolderDocs(result.folder, null, [result.doc]);
        setNamed({ words, results, pending, cut, partial, roots });
        if (pending) timer = setTimeout(ask, asked++ < NAMES_ASKED_AGAIN ? 1000 : NAMES_LATER);
      }, () => { if (live) setNamed({ words, results: [], failed: true }); });
    }, files ? 0 : 120);
    return () => { live = false; clearTimeout(timer); };
  }, [words, files, scopes, retryNames]);

  // 这些字的回答来了；还没来时列着的是上一次的回答（stale）
  const searched = !!words && (files || found?.words === words);
  const stale = !files && !!words && !!found && !searched;
  const namedNow = !!words && named?.words === words;

  // 最近打开的（没有字时快速打开列它们，找到的文件里它们排前面）：离开过的页（recall.ts），再是开着的标签；现在显示的不列
  const recents = useMemo(() => {
    const { tabs, active: shown } = tabsStore.get();
    const here = tabs.find(tab => tab.id === shown)?.target.slug;
    const keys = [...recentlyLeft(), ...tabs.filter(tab => tab.target.kind === 'document').map(tab => tab.target.slug)].map(keyEntry);
    return [...new Set(keys)].filter(slug => {
      const report = ws.reports[slug];
      const folder = report?.workspace && ws.folders[report.workspace];
      if (slug === here || report?.kind !== 'folder' || !folder || folder.there === false || folder.replaced) return false;
      // Keep quick-open history as before. The general search must not suggest hidden paths.
      return files || (!report.unlisted && !folder.loose);
    });
  }, [files, ws.reports, ws.folders]);

  // 正文找到的、还没有文件 id 的几篇（slug 是它的路径）：不在 reports 里，照服务器答的画
  const light = useMemo(() => new Map((found?.results ?? []).flatMap((result): [string, Found][] => (result.doc && result.doc.id === undefined ? [[result.slug, result.doc]] : []))), [found]);
  const entries = useMemo(() => {
    const remote = !files && words && found ? found.results.filter(result => ws.reports[result.slug] || light.has(result.slug)) : [];
    const hits = new Map(remote.map(result => [result.slug, result.hits]));
    const order = remote.slice(0, DOCS_MOST).map(r => r.slug); // 服务排好的：标题里有的在前，再看找到几处
    const pages = !files && words ? ws.pages.filter(page => pageTitle(page).toLowerCase().includes(words) || page.slug.includes(words)).map<Entry>(page => ({ slug: page.slug, page: true })) : [];
    // 文件：服务器的排序分，加上最近打开的一点（越近越多），分一样的最近的在前
    const boost = (slug: string | undefined) => { const at = slug ? recents.indexOf(slug) : -1; return at < 0 ? 0 : Math.max(0, 60 - at * 6); };
    const fileRows: FileEntry[] = !words
      ? recents.slice(0, files ? RECENT_MOST : FILES_IN_SEARCH).map(slug => { const report = ws.reports[slug]; return { slug, folder: report.workspace ?? '', path: report.rel ?? '', name: report.name ?? report.title, format: report.format }; })
      : (named?.results ?? [])
        .map(result => ({ file: { slug: result.slug, folder: result.folder, path: result.path, name: result.name, format: result.doc?.format ?? result.format }, rank: result.score + boost(result.slug) }))
        .sort((a, b) => b.rank - a.rank)
        .slice(0, files ? 50 : FILES_IN_SEARCH)
        .map(row => row.file);
    const fileEntries = fileRows.map<Entry>((file, i) => ({ slug: `${file.folder}:${file.path}`, file, ...(i === 0 && !files ? { head: words ? t('文件@section') : t('最近打开') } : {}) }));
    const docEntries = order.flatMap<Entry>(slug => {
      const [first, ...rest] = hits.get(slug) ?? [];
      return [{ slug, hit: first }, ...rest.map(hit => ({ slug, hit, more: true }))];
    });
    const later = [...pages, ...docEntries];
    if (fileEntries.length && later.length) later[0] = { ...later[0], head: t('文档') };
    return [...fileEntries, ...later];
  }, [ws, words, found, light, named, files, recents]);
  // 没挑时：有字、或是快速打开（Ctrl+P 再 Enter 回到上一个文件），第一行选着，Enter 就打开它；搜索里还没打字，列的只是最近打开的，一行也不选着
  // （用户 2026-12-26：点击搜索，最近打开的那一个一直是高亮选中状态），按 ↓ 或指到才选
  const idx = active === null ? (words || files ? 0 : -1) : clamp(active, 0, Math.max(0, entries.length - 1));
  // 它在哪里：文件夹的名字和它所在的子文件夹
  const placeOf = (folder: string, path: string) => [ws.folders[folder]?.name, ...path.split('/').slice(0, -1)].filter(Boolean).join(' / ');
  const path = (slug: string) => {
    const report = ws.reports[slug];
    const doc = light.get(slug);
    if (doc) return placeOf(doc.folder, doc.path);
    return report ? placeOf(report.workspace ?? '', report.rel ?? '') : '';
  };
  const tokens = useMemo(() => words.split(' ').filter(Boolean), [words]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (idx <= 0) list.scrollTop = 0;
    else list.querySelector('.search-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [idx, words, entries[idx]?.slug]);

  // 键盘走到的那一项（第一项是一直选着的，不算）：停下来就请服务先把它做好（state/ahead.ts，和光标停在上面一样）
  const picked = idx > 0 && !entries[idx]?.page && !light.has(entries[idx]?.slug ?? '') ? entries[idx]?.file ? entries[idx].file?.slug : entries[idx]?.slug : undefined;
  useEffect(() => {
    restOnEntry(picked ?? null);
    return () => restOnEntry(null);
  }, [picked]);

  // intent（TB3，state/tabOpen.ts clickIntent）：Mod+Enter、Ctrl、⌘+点击和中键在这个窗口的新标签里打开（同一个文件开着就换过去；浏览器版也是，
  // 用户 2026-12-17 第 55 条），Alt+Enter、Alt+点击在右侧，别的在当前标签里
  const go = (i: number, intent: OpenIntent = 'replace') => {
    const entry = entries[i];
    // While typing, the previous rows stay visible. Don't open a stale result on a quick Enter.
    if (!entry || (words && (entry.file ? !namedNow : !entry.page && !searched))) return;
    closeSearch();
    const how: OpenIntent = opening === 'new' || opening === 'side' ? opening : intent; // Ctrl/⌘+T 打开的（TB4）：选中的都进新标签，向右分屏打开的都开在右侧；否则照这一下怎么点的（TB3：Ctrl/⌘ 新标签，Alt 在右侧）
    if (entry.file) openFile(entry.file, how);
    else if (entry.page) void openCustomPage(entry.slug, { intent: how });
    else void openFound(light.get(entry.slug), entry.slug, entry.hit, words, how);
  };
  // 片段：回答是这些字的，加粗服务器给的那一处；上一次的回答里的，照现在的字加粗
  const shownSnippet = (hit: api.SearchHit) => (stale ? marked(hit.text, words) : snippet(hit));
  const optionId = (i: number) => `${listId}-${i}`;
  const waiting = !!words && (!namedNow || !searched);
  const textFailed = !files && searched && found?.failed;
  const namesFailed = namedNow && named?.failed;
  const error = textFailed && namesFailed ? t('搜索暂时不可用') : textFailed ? t('暂时无法搜索文档内容') : namesFailed ? t('暂时无法搜索文件名') : '';
  const retry = () => {
    input.current?.focus();
    if (textFailed) { setFound(null); setRetryText(n => n + 1); }
    if (namesFailed) { setNamed(null); setRetryNames(n => n + 1); }
  };
  // 向右分屏打开的：输入框里说选中的开在哪一侧（它在左边时说左侧）
  const hint = files && opening === 'side' ? (toSide() === 'left' ? t('选一个文件，在左侧打开…') : t('选一个文件，在右侧打开…')) : files ? t('按文件名或路径打开…') : t('搜索文档…');
  const incomplete = (searched && found?.pending) || (namedNow && named?.pending);
  // 文件名那一段还没读完的文件夹（没及时回答、还在读）的名字：侧栏里的叫法，没有就用服务说的
  const reading = namedNow && named?.pending ? (named.roots ?? []).filter(root => root.state === 'waiting' || root.state === 'running').map(root => ws.folders[root.id]?.name || root.name || '').filter(Boolean) : [];
  const looking = searched && found?.looking;
  // 有几个文件只按名字找过、为什么，和列不完的：读完、找完了才说
  const told = !files && searched && !incomplete && !looking && found ? [
    !!found.cloud && t('有 {0} 个文件只在云端，只按名字找过', found.cloud),
    !!found.room && t('文字太多，有 {0} 个文件只按名字找过', found.room),
    !!found.named && t('暂时存不下搜索要用的内容，有 {0} 个文件只按名字找过', found.named),
    !!found.more && t('结果很多，只列出了一部分'),
  ].filter(Boolean) : [];
  const empty = waiting || error || incomplete || looking ? '' : files
    ? (!words ? t('没有最近打开的文件，输入文件名或路径') : t('没有找到文件'))
    : !words ? t('输入标题、正文片段或文件名开始搜索。') : t('没有找到结果');

  return (
    <div ref={overlay} className="modal search-overlay" onPointerDown={e => { if (e.target === e.currentTarget) closeSearch(); }}>
      <div ref={panel} className="search-panel" role="dialog" aria-modal="true" aria-label={files ? t('快速打开') : t('搜索文档')}>
        <div className="search-bar">
          <Icon name="search" />
          <input
            ref={input}
            role="combobox"
            aria-label={hint}
            aria-controls={listId}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-activedescendant={entries.length && idx >= 0 ? optionId(idx) : undefined}
            autoComplete="off"
            placeholder={hint}
            value={q}
            onChange={e => { setQ(e.target.value); setActive(null); }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                setActive(clamp(idx + (e.key === 'ArrowDown' ? 1 : -1), 0, entries.length - 1));
              } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                go(idx, clickIntent(e));
              }
            }}
          />
          {/* 等过 0.3 秒还没回答才淡出来（key：每换一次字重新等） */}
          {waiting && <span key={words} className="search-wait" aria-hidden="true">{t('正在搜索…')}</span>}
          {/* 回答来了，本地文件夹还有文档没读进搜索、或第一遍还没读完（C1）：同一个位置说一句结果不完整，读完就收起 */}
          {!waiting && !incomplete && looking && <span key={`${words}:looking`} className="search-wait" role="status">{t('正在搜索…')}</span>}
          {!waiting && incomplete && <span key={`${words}:pending`} className="search-wait" role="status">{reading.length ? t('“{0}” 还在读取，结果可能不全', reading.join(t('、'))) : t('结果不完整，正在读取本地文件夹…')}</span>}
          {q && <button type="button" className="icon-btn search-clear" aria-label={t('清除搜索')}
            onClick={() => { setQ(''); setActive(null); input.current?.focus(); }}><Icon name="close" /></button>}
          {!q && <button type="button" className="icon-btn search-escape" aria-label={t('关闭')} aria-keyshortcuts="Escape" onClick={closeSearch}><Icon name="close" /></button>}
        </div>
        {error && <div className="search-error">
          <span role="status">{error}</span><button type="button" className="dialog-btn" onClick={retry}>{t('重试')}</button>
        </div>}
        <div className="search-list" ref={listRef} id={listId} role="listbox" aria-label={files ? t('快速打开') : t('搜索文档')} aria-busy={waiting}>
          {entries.length ? (
            <>
              {/* 列的就是找到的，不写「匹配结果」（用户 2026-11-17）；文件和文档都有时，两段各有一个小标题 */}
              {entries.map((entry, i) => {
                const { slug, hit, more, file } = entry;
                // 第二行：正文片段；没有片段时是它在哪里（文件夹和子文件夹），再没有就是它的说明
                const report = entry.page || file ? undefined : ws.reports[slug];
                const known = entry.page || file ? undefined : light.get(slug);
                const title = known ? splitName(known.name)[0] : report ? reportTitle(report) : '';
                const fileReport = file?.slug ? ws.reports[file.slug] : undefined;
                // Some Gallery HTML pages index the heading as the first hit. Its title already highlights
                // that exact match, and the row still opens at the heading. Keep every other occurrence.
                const sameHeading = !more && hit?.index === 0 && title && tidy(hit.text) === tidy(title);
                const sub = file ? placeOf(file.folder, file.path) : entry.page ? t('自定义页') : sameHeading ? null : hit ? shownSnippet(hit) : known || report ? (path(slug) || report?.description) : '';
                const props = { id: optionId(i), role: 'option', 'aria-selected': i === idx, className: cls('search-item', !more && Boolean(sub) && 'two', hit && 'with-hit', more && 'more', file && 'file', i === idx && 'active'), onMouseMove: () => i !== idx && setActive(i), onClick: (e: { ctrlKey: boolean; metaKey: boolean; altKey?: boolean }) => go(i, clickIntent(e)), ...middleOpens(how => go(i, how)) };
                const head = entry.head ? <div className="menu-head" role="presentation">{entry.head}</div> : null;
                if (more) return <div key={`${slug}:${hit!.index}`} {...props}><span className="search-sub search-snippet">{shownSnippet(hit!)}</span></div>;
                if (file) {
                  const [stem, extension] = splitName(file.name);
                  return (
                    <Fragment key={`file:${entry.slug}`}>
                      {head}
                      <div {...props} data-entry={file.slug} data-path={file.path} data-folder={file.folder}>
                        <span className="pg-icon"><PageIcon icon={fileReport?.icon} fallback={iconOfFile(file.name, file.format)} /></span>
                        <span className="search-main">
                          <span className="t">{markedWords(stem, tokens)}{extension && <span className="search-ext">{markedWords(extension, tokens)}</span>}</span>
                          {sub ? <span className="search-sub path" data-tip-cut="">{sub}</span> : null}
                        </span>
                      </div>
                    </Fragment>
                  );
                }
                const page = entry.page ? pageOf(slug, ws) : undefined;
                return (
                  <Fragment key={entry.page ? `@${slug}` : slug}>
                    {head}
                    <div {...props} data-entry={entry.page || known ? undefined : slug} data-path={known?.path}>
                      <span className="pg-icon">{entry.page ? <PageIcon icon={page?.icon} fallback="board" /> : <PageIcon icon={report?.icon} fallback="page" />}</span>
                      <span className="search-main">
                        <span className="t">{marked(entry.page ? pageTitle(page) : title, words)}</span>
                        {sub ? <span className={cls('search-sub', hit ? 'search-snippet' : 'path')} data-tip-cut="">{sub}</span> : null}
                      </span>
                    </div>
                  </Fragment>
                );
              })}
            </>
          ) : empty && <div className="menu-empty" aria-hidden="true">{empty}</div>}
          {/* 文件名的遍历到了上限停下（每个文件夹 20 万个名字）：说一句，找不到的文件可能在后面（输入完整的路径照样找得到） */}
          {namedNow && named?.cut && <div className="menu-empty search-cut">{t('文件太多，有的文件夹只找了前 20 万个名字')}</div>}
          {/* 有文件夹没读全（①：没有权限、读不出来）：读完了也说一句，不再问（侧栏那一栏最后说是哪些） */}
          {!incomplete && ((searched && found?.partial) || (namedNow && named?.partial)) && <div className="menu-empty search-cut search-partial">{t('有的文件夹没有读全，那里的文件可能搜不到')}</div>}
          {told.map(line => <div key={String(line)} className="menu-empty search-cut search-told">{line}</div>)}
        </div>
        <output className="search-announcement" aria-live="polite">
          {!!entries.length ? !waiting && words && t('搜索结果共 {0} 项', entries.length) : empty}
        </output>
      </div>
    </div>
  );
}

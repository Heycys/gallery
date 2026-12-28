import { t } from '../../../shared/i18n/index.mjs';
import { entryIn, parseExtensionKey } from '../../../shared/extension-sidebar.mjs';
import { placeIn } from '../../../shared/reading-place.mjs';
import { splitDocumentHash } from '../../../shared/page-address.mjs';
import { expandFolderLink, folderPageIndex, inTrash, isShortFolderLink, linkedPages, pageId, pageLink, pageOfLink, pagesOfLink, shortFolderLink, shortPageId } from '../../../shared/page-links.mjs';
import { toast } from '../components/Toast';
import { createStore } from '../lib/store';
import { leaveReport } from '../session/guard';
import type { PagePlace, PageSpot, SaveReceipt } from '../session/protocol';
import { can, sessionStore } from '../session/sessionStore';
import { paneFrame } from '../session/frames';
import { focusSession } from '../session/panes';
import { bindPane, focusedPane, paneState, waitForPane } from '../session/panes';
import { draftParts, firstPage, isFolderDoc, pageOf, refreshWorkspace, workspaceStore, type WorkspaceState } from '../workspace/store';
import { setMobileOpen } from './sidebar';
import { consumeExtensionSettingsLink } from './extensionSettings';
import { setExpandedKey } from './tree';
import { arrive, holdViews, leftView } from './recall';
import { TAB_FACES, docTabs, identityOf, normalizeTabs, sameTarget, savedOf, tabKey, type OpenIntent, type TabFace, type TabTarget } from './tabs';
import { DEFAULT_RATIO, groupOf, groupOfTab, otherSlot, paneOfTab, readSplit, splitOf, splitStore, type PaneId, type SplitState } from './split';
import { blocksPairedView, closeSide, focusPane, keysTo, openToRight, openToSide, pairedSourcePane, viewIn } from './splitNav';
import { closeGuarded, confirmClose } from './tabGuard';
import { closedTabs, type ClosedTab } from './closedTabs';
import { faceChange, handFace, takeRefused } from './handoff';
import { takeHandoff } from './windowHandoff';
import { tabHistory, type HistoryEntry } from './tabHistory';
import { formatById } from '../../../shared/format-rows.mjs';
import { revealLine } from './revealLine';
import { miniWindow, stopWaiting, waitingWindow } from '../windowKind';
import { firstFolderDoc, folderAddressWaits, learnFolderAddress, learnFolderDoc, revealFolderEntry } from './folders';
import { PROJECT_ID, isFolderId } from '../../../shared/project-id.mjs';
import { PREVIEW_GRANT_ID, isPreviewGrantId } from '../../../shared/project-id.mjs';

/** 文件夹里的文档的地址：~fp-<文件夹 id>/<链接>（docs/folders.md），带块时后面再接 /<块 id> */
const PROJECT_HASH = new RegExp(`^~(${PROJECT_ID})/([^/]+)(?:/(.+))?$`);

/**
 * 当前打开的文档 + 地址栏 hash 同步（#<文件名的词>-<八位页面 id>，支持浏览器前进后退）。链接从文件名和文件 id 算出来，和服务器、文档页是同
 * 一个算法（shared/page-links.mjs），什么都不用记：所以文件一改名地址栏就跟着改；读地址时只看页面 id，
 * 前面的词只是标签，所以改名前记下的地址一直打得开；history 的 state 记条目，所以前进后退不受改名影响。
 * #~fp-…/<链接>/<块 id>（复制块链接，shared/page-address.mjs）打开文档并定位到块，定位完地址栏也换成链接。
 * 兼容带文件夹前八位和完整文件夹 id 的链接。旧版工作区前缀 #~ws-…/… 不属于文件夹。
 * 切换报告一律经过 leaveReport()：报告页先保存还在等的修改。它保存的同时新报告已经开始载入：current、侧栏、
 * 地址栏在点下去时就是新的，报告区在新页面画好、旧页面回答了以后才换过去（ReportView）。
 * 离开一页时读者在哪里由 recall.ts 记在内存里，侧栏、链接、后退前进回到它时放回去（ReportView 换上之前放好）；要去自己的地方的打开
 * （带块的地址、搜索的定位、改标题、在地址栏里打开的地址）说 fresh，从开头开始或去那里。
 * 一页里点链接跳到本页的块（页面的 jump）也加一条历史，像浏览器跳到页内锚点一样：离开的那条记下页面给的位置（place），
 * 新的一条记块，地址栏不变；后退、前进只在页面里走（show-place、reveal-block），不重新读列表也不重新打开（stepWithin、within）。
 * 自定义页（src/shared/pages.mjs）也在这里打开：地址是 #@<slug>（slug 和文档的链接里都不会有 @），history 的 state 记 { page }，
 * 地址栏里什么都没有时进侧栏头部的第一个自定义页（有的话）：没有哪一页因为 slug 特殊。
 * 沙箱 iframe 里 history.pushState 会抛异常，所以一律 try/catch。
 * 文档的源码、原文视图（A5，docs/workbench.md「Source view」）：Current 带 face，地址在链接后面接 ?view=source（或 raw），history 的 state 记 face；
 * 读地址时先把它拿下来（readHash 不带它，readFace 是它），所以别的地址规矩照旧；刷新、后退前进回到那个视图。
 * 桌面版的窗口里返回、前进按标签记（TB6，docs/workbench.md「Each tab's way back」，historyByTab）：每个标签自己的几步在 state/tabHistory.ts，
 * 窗口的历史只是它的影子：标签里的导航照旧加一条（pushState），换标签只换掉这一条（replaceState），返回、前进不动窗口的历史，
 * 只在活动标签的几步里走（stepTab：换掉窗口的这一条，再像 popstate 到那一条一样办，followAddress）；Chromium 自己走的窗口历史
 * （鼠标侧键落在工作台接不住的框里）在 currententrychange 时翻译成活动标签的一步（windowMoved），它的 popstate、hashchange 不再办。
 */
/**
 * 打开着的是什么：文件夹里的一份文档（slug 是条目 ~fp-<文件夹 id>/<文件 id>），一个自定义页（docs/workbench.md「Custom pages」），
 * 或扩展提供的一个条目（「Extension columns」：内容区里显示那个网页，不建会话；slug 是条目的键 ~<扩展 id>/<条目 id>，地址栏就是 #~<扩展 id>/<条目 id>）
 */
export interface Current { kind: 'document' | 'page' | 'extension' | 'file'; slug: string; face?: TabFace }

export interface NavState {
  current: Current | null;
  /** 每次需要“在侧栏里定位当前报告”时加一 */
  revealNonce: number;
}

/**
 * 打开着的那个就是窗口的活动标签（state/tabs.ts，docs/workbench.md「Document tabs」）：每次写 current 之前先在 docTabs 里定好是哪个标签
 * （goTo、ensureCurrent），current 是那个标签的 target。navStore 的样子不变，订阅它的照旧；标签列表另在 tabsStore
 */
export const navStore = createStore<NavState>({ current: null, revealNonce: 0 });
// An initial settings address is not a document address.
consumeExtensionSettingsLink();
// 读者离开的那一页还开在一个标签里时，那个标签记下它的位置（不过期）；换回那个标签时 recall 先问它
holdViews({ keep: (key, view) => docTabs.keepView(key, view), take: (key, options) => docTabs.takeView(key, options) });
/** 刚恢复了标签（TB8，restoreTabs）、还没打开过别的：ensureCurrent 第一次打开地址说的时开在新标签里（开着的换过去） */
let restoredFresh = false;
/** 等着恢复标签（问外壳要上次的标签，holdForTabs）：这期间 ensureCurrent 不打开什么，等完了再来一次 */
let tabsHeld = false;

/** 自定义页在工作台地址和会话里的写法：@<slug> */
export const pageKey = (slug: string) => `@${slug}`;
/** 地址（hash）是不是一个自定义页的（#@<slug>）：是的话它的 slug */
const pageOfHash = (hash: string) => (hash.startsWith('@') && !hash.includes('/') ? hash.slice(1) : null);
/** 打开着的文档的 slug；打开的是自定义页、或什么都没打开时 null */
export const currentDocument = (state: NavState = navStore.get()) => (state.current?.kind === 'document' ? state.current.slug : null);
/** 打开着的自定义页的 slug，没有时 null */
export const currentPage = (state: NavState = navStore.get()) => (state.current?.kind === 'page' ? state.current.slug : null);
/** 侧栏里打开着的那一条（文档或扩展的条目），没有时 null */
export const currentEntry = (state: NavState = navStore.get()) => (state.current && state.current.kind !== 'page' ? state.current.slug : null);
const same = (a: Current | null, b: Current | null) => sameTarget(a, b);
/**
 * 扩展提供的条目（键 ~<扩展 id>/<条目 id>）和它的扩展，列表里没有时 undefined。条目的 id 在扩展改写文件后保持不变，所以打开着的条目跟着它走
 */
export function extensionEntry(key: string, ws: WorkspaceState = workspaceStore.get()) {
  const named = parseExtensionKey(key);
  const extension = named ? ws.extensions.find(item => item.id === named.extension) : undefined;
  const entry = named && extension ? entryIn(extension.entries, named.entry) : null;
  return extension && entry ? { extension, entry } : undefined;
}
/** 键里的扩展现在读不出文件（条目暂时都不见了）：打开着的条目不因此关掉，等文件好了或者被扩展移除 */
export const extensionUnreadable = (key: string, ws: WorkspaceState = workspaceStore.get()) => {
  const named = parseExtensionKey(key);
  return Boolean(named && ws.extensions.find(item => item.id === named.extension)?.error);
};
/**
 * 「全部文件」里一个文件的信息页（A4，features/report/FileInfo.tsx）：键 ~fp-<文件夹 id>/<相对路径>，地址 #~fp-<文件夹 id>?file=<相对路径>（编码过的）
 */
const FILE_HASH = /^~(fp-[a-z2-7]{26})\?file=(.+)$/;
/**
 * 单独查看的一个文件（预览授权，媒体查看 P7，docs/folders.md「A file looked at by itself」：不在已添加文件夹里的图片、PDF、音视频）：
 * 键 ~pv-<id>/<它的名字>（和文件夹里的文件一样是 file，fileParts 照样拆出 id 和名字），地址 #~pv-<id>（名字按 ws.previews 补上）
 */
const GRANT_HASH = new RegExp(`^~(${PREVIEW_GRANT_ID})$`);
/** 预览授权 id 的键（名字是 ws.previews 里它的；还没读到、已经忘掉的没有名字） */
export const grantSlug = (id: string, ws: WorkspaceState = workspaceStore.get()) => `~${id}/${ws.previews?.find(grant => grant.id === id)?.name ?? ''}`;
/** 地址（hash，读出来的）是不是一个文件的信息页的：是的话它的键 */
const fileOfHash = (hash: string) => {
  const match = FILE_HASH.exec(hash);
  if (match) return `~${match[1]}/${match[2]}`;
  const grant = GRANT_HASH.exec(hash);
  return grant ? grantSlug(grant[1]) : null;
};
/** 信息页的键里的文件夹 id 和相对路径 */
export const fileParts = (slug: string) => { const at = slug.indexOf('/'); return { id: slug.slice(1, at), rel: slug.slice(at + 1) }; };
const fileHash = (slug: string, encode: boolean) => { const { id, rel } = fileParts(slug); return isPreviewGrantId(id) ? `~${id}` : `~${id}?file=${encode ? encodeURIComponent(rel) : rel}`; };
/** 打开「全部文件」里一个文件的信息页（打不开的文件、链接：FileInfo.tsx） */
export const openFileInfo = (id: string, rel: string, options: Omit<GoOptions, 'reveal' | 'face'> = {}) => goTo({ kind: 'file', slug: `~${id}/${rel}` }, { ...options, reveal: false });
/**
 * 在活动标签里换成同一个文件夹里的另一个文件（看图的 ←/→、‹ ›，媒体查看 P4，features/preview/ImageView.tsx）：标签的键跟着换，
 * 地址换掉这一条、不加历史（翻了几十张以后，返回一下就回到翻图之前）；那个文件开在别的标签里时换到那个标签
 */
export const swapFile = (id: string, rel: string) => goTo({ kind: 'file', slug: `~${id}/${rel}` }, { push: false, reveal: false, intent: 'replace' });
/** 打开单独查看的一个文件（预览授权 id，媒体查看 P7）：它的文件视图 */
export const openGrant = (id: string, options: Omit<GoOptions, 'reveal' | 'face'> = {}) => goTo({ kind: 'file', slug: grantSlug(id) }, { ...options, reveal: false });
/** 一个文件的键说的那个文件在不在：文件夹里的看文件夹还在不在（文件本身不在了，文件视图自己说），预览授权的看它还在不在 ws.previews 里 */
const fileThere = (ws: WorkspaceState, slug: string) => {
  const { id } = fileParts(slug);
  return isPreviewGrantId(id) ? Boolean(ws.previews?.some(grant => grant.id === id)) : Boolean(ws.folders[id]?.there);
};

/** 它在不在、能不能打开（文档在读到的文件夹文档里，自定义页在页面列表里，扩展的条目是有网址的、在扩展的文件里的，文件的信息页在它的文件夹还在时） */
export const there = (ws: WorkspaceState, target: Current) => (target.kind === 'page' ? Boolean(pageOf(target.slug, ws))
  : target.kind === 'extension' ? Boolean(extensionEntry(target.slug, ws)?.entry.url)
  : target.kind === 'file' ? fileThere(ws, target.slug)
    : Boolean(ws.reports[target.slug]));
/**
 * 打开着的那个留不留着：在的留着；扩展的条目在扩展的文件暂时读不出来时也留着（等文件好了再看它还在不在）。
 * 只管已经打开着的：读不出来的时候不能新打开那个扩展的条目（不知道有没有这一条，goTo 用 there）
 */
const stays = (ws: WorkspaceState, target: Current) => there(ws, target) || (target.kind === 'extension' && extensionUnreadable(target.slug, ws));
/**
 * 开着两个以上标签时（TB7，docs/workbench.md「A tab follows its file」）：target 开在一个标签里，它不在了也留着（变灰，换到它时文档区说它怎么了：
 * features/report/TabMissing.tsx），不换成别的。一个标签时和以前一样
 */
const keptGone = (target: Current) => docTabs.store.get().tabs.length > 1 && Boolean(docTabs.tabOf(target));
/** 活动标签开着的找不到了、标签留着（keptGone）：ReportView 显示缺失页 */
export const tabGone = (target: Current, ws: WorkspaceState = workspaceStore.get()) => !stays(ws, target) && keptGone(target);
/** 文件夹里的一篇文档；face：它的源码、原文视图（它的格式有这个视图时，facesOf） */
const entry = (slug: string, face: TabFace | null = null): Current => ({ kind: 'document', slug, ...(face && facesOf(slug).includes(face) ? { face } : {}) });
/** 一篇文档的格式有的另一种视图（src/shared/format-rows.mjs 的 views：Markdown、Gallery 文档、普通网页有 source，CSV、JSONL 有 raw） */
export function facesOf(slug: string, ws: WorkspaceState = workspaceStore.get()): TabFace[] {
  const views: readonly string[] = formatById(ws.reports[slug]?.format ?? '')?.views ?? [];
  return TAB_FACES.filter(face => views.includes(face));
}

/**
 * 地址（hash）后面的视图：#…?view=source（A5）；拿下来的地址和视图。再后面可以接行（?line=40-45，CLI 的 gallery open --line，revealLine.ts）：
 * 它先拿掉，readLine 是它，所以块、视图的规矩照旧
 */
const rawHash = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } };
const expandAddress = (hash: string) => {
  const { folders, pageConflicts } = workspaceStore.get();
  return expandFolderLink(hash, Object.keys(folders), (id: string) => pageConflicts === null || pageConflicts?.[id] ? null : currentIndex().pages.resolve(id));
};
function compactAddress(slug: string) {
  const { folders, pageConflicts } = workspaceStore.get();
  const { links, pages } = currentIndex();
  return shortFolderLink(links.get(slug) ?? slug, Object.keys(folders), pageConflicts, draftParts(slug)?.slug, pages.conflicts);
}
const readHash = () => expandAddress(splitDocumentHash(rawHash()).hash);
const readFace = () => splitDocumentHash(rawHash()).face;
/** 地址上要的行（?line=40、?line=40-45），没有时 null */
const readLine = () => splitDocumentHash(rawHash()).line;
/** 地址上接的视图 */
const faceSuffix = (face: TabFace | null | undefined) => (face ? `?view=${face}` : '');

/** 读到过的每篇文件夹文档的链接（条目 → 地址）：~fp-<文件夹 id>/ 加文件名的词和页面 id（docs/folders.md「Ids」：改名后跟着换，不随页面上的标题） */
let indexed: { reports: WorkspaceState['reports']; links: Map<string, string>; pages: ReturnType<typeof folderPageIndex> } | null = null;
function currentIndex() {
  const { reports } = workspaceStore.get();
  if (indexed?.reports === reports) return indexed;
  const links = new Map<string, string>();
  const files: [string, string][] = [];
  for (const report of linkedPages(reports)) {
    links.set(report.slug, folderLink(report));
    const parts = draftParts(report.slug);
    if (parts && isFolderId(parts.ws)) files.push([parts.ws, parts.slug]);
  }
  indexed = { reports, links, pages: folderPageIndex(files) };
  return indexed;
}
const currentLinks = () => currentIndex().links;
/** 一篇文件夹文档的链接：~fp-<文件夹 id>/ 加它的链接 */
function folderLink({ slug, title }: { slug: string; title?: string }) {
  const parts = draftParts(slug);
  return parts ? `~${parts.ws}/${pageLink({ slug: parts.slug, title })}` : slug;
}
/** 地址（hash，# 后面的）指的文档和块：~fp-<文件夹 id>/<链接>[/<块 id>]，按那个文件夹里读到过的文档认；别的样子的不认 */
function addressOf(hash: string): { slug: string; block: string | null } | null {
  const project = PROJECT_HASH.exec(expandAddress(hash));
  if (!project) return null;
  const [, ws, name, block = null] = project;
  const own = new Map<string, string>();
  for (const [slug, link] of currentLinks()) {
    const parts = draftParts(slug);
    if (parts?.ws === ws) own.set(parts.slug, link.slice(ws.length + 2));
  }
  const conflicts = workspaceStore.get().pageConflicts?.[shortPageId(name) ?? ''];
  if (conflicts && conflicts.filter(folder => folder === ws).length > 1) return null;
  const matches = pagesOfLink(own, name);
  return matches.length === 1 ? { slug: `~${ws}/${matches[0]}`, block } : null;
}
/** 显示着的报告页滚到了哪里（iframe 和工作台同源）：滚动位置和窗口顶上的元素（reading-place.mjs），回来时按元素放回，读者展开过的折叠块在新页面里是收起的 */
function readerPlace() {
  const page = paneFrame()?.contentWindow;
  try { return page ? placeIn(page) : null; } catch { return null; }
}
/** 这一次换到了另一个标签（from：之前活动的那个，窗口里还没有标签时 null）：桌面版里换标签不加一条历史（TB6）；浏览器版照旧是窗口的一条历史，换标签也加一条 */
interface Switched { from: string | null }

/**
 * 记一条历史：push 加一条（离开的那一条先记下读者在哪里），不然换掉这一条。switched：这一次换了标签（goTo、ensureCurrent 说），
 * 桌面版里窗口的这一条换成那个标签现在的那一步，不加一条
 */
function writeHistory(target: Current, push: boolean, switched: Switched | null = null) {
  if (target.kind !== 'document') return putHistory(target, stepState(target), hashOf(target), push, null, switched);
  const { slug } = target;
  // 同一份文档的这一条还记着页内跳转的位置：换掉时留着它
  const keeps = (old: EntryState) => old?.slug === slug && (old?.face ?? null) === (target.face ?? null);
  putHistory(target, stepState(target), hashOf(target), push, keeps, switched);
}

/** target 那一步的 history state：自定义页 { page }，扩展的条目 { extension }，文件的信息页、单独查看的文件 { file }，文档 { slug, face? } */
function stepState(target: Current): Record<string, unknown> {
  const { slug } = target;
  if (target.kind === 'page') return { page: slug };
  if (target.kind === 'extension') return { extension: slug };
  if (target.kind === 'file') return { file: slug };
  return { slug, ...(target.face ? { face: target.face } : {}) };
}

/**
 * target 在地址栏里的样子（#…，writeHistory 写的就是它）：自定义页 #@<slug>，扩展的条目它的键，文件的信息页、单独查看的文件 fileHash，文档它的链接（带视图）。
 * 另开窗口、移到另一个窗口（state/windowHandoff.ts）的地址也照它
 */
export function hashOf(target: Current) {
  const { slug } = target;
  if (target.kind === 'page') return `#${pageKey(slug)}`;
  if (target.kind === 'extension') return `#${slug}`;
  if (target.kind === 'file') return `#${fileHash(slug, true)}`;
  return `#${compactAddress(slug)}${faceSuffix(target.face)}`;
}

/** writeHistory 的那一步写进窗口的历史（浏览器版，和以前一样），桌面版写进活动标签的几步（putTabStep） */
function putHistory(target: Current, state: Record<string, unknown>, url: string, push: boolean, keeps: ((old: EntryState) => boolean) | null, switched: Switched | null) {
  if (historyByTab()) return putTabStep(target, state, url, push, keeps, switched);
  try {
    if (push) {
      history.replaceState({ ...history.state, view: readerPlace() }, '');
      history.pushState(state, '', url);
    } else history.replaceState(keeps?.(history.state) ? { ...history.state } : state, '', url);
  } catch { /* 沙箱环境不支持 */ }
}

// ---------- 每个标签自己的返回、前进（TB6，桌面版） ----------

interface NavigationEntryLike { key: string; index: number; url: string | null }
interface NavigationApiLike extends EventTarget { currentEntry: NavigationEntryLike | null; entries(): NavigationEntryLike[] }
const navigationApi = (): NavigationApiLike | null => {
  const api = (window as Window & { navigation?: NavigationApiLike }).navigation;
  return api && typeof api.entries === 'function' ? api : null;
};
/**
 * 这个窗口的返回、前进按标签记：桌面版的窗口（window.galleryDesktop，和 tabOpen.ts desktopWindow 同一个判断）里，有 Navigation API
 * （认得出哪一下是 Chromium 自己走的窗口历史）时。浏览器版也有标签（用户 2026-12-17），但返回、前进是浏览器自己的按钮和键，照旧是窗口的一条历史：
 * 换标签也加一条，后退回到上一个看的那一页（它开在别的标签里时换到那个标签）
 */
export function historyByTab() {
  const api = (window as Window & { galleryDesktop?: unknown }).galleryDesktop;
  return Boolean(api && typeof api === 'object') && navigationApi() !== null;
}
/** 活动标签能不能返回、前进（标题栏的两个按钮、菜单的「返回」「前进」） */
export const tabCan = () => tabHistory.can(docTabs.store.get().active);
/** 活动标签的几步变了、换了标签时叫 listener；返回停止的函数 */
export function onTabSteps(listener: () => void): () => void {
  const stopSteps = tabHistory.store.subscribe(listener);
  const stopTabs = docTabs.store.subscribe(listener);
  return () => { stopSteps(); stopTabs(); };
}
// 关掉的标签（和恢复时另发 id 的）的几步丢掉
docTabs.store.subscribe(() => tabHistory.keep(docTabs.store.get().tabs.map(tab => tab.id)));

/** 正在写窗口的历史（自己的 pushState、replaceState）：currententrychange 不当成别人走的 */
let writing = false;
/** 写窗口的历史（自己的） */
function ours(write: () => void) {
  writing = true;
  try { write(); } catch { /* 沙箱环境不支持 */ } finally { writing = false; }
}
/** 窗口的这一条换成 tab 现在的那一步（push：加一条） */
function showStep(tab: string, push: boolean) {
  const entry = tabHistory.current(tab);
  if (entry) ours(() => (push ? history.pushState(entry.state, '', entry.url) : history.replaceState(entry.state, '', entry.url)));
}
/** 一条窗口历史的地址：# 起的；没有 # 的是工作台的根（路径和查询） */
function urlOf(address: string | null) {
  try {
    const url = new URL(address ?? '');
    return url.origin === location.origin && url.pathname === location.pathname ? url.hash || `${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}

/** 这一次载入以后补过一次了（seedHistory） */
let seeded = false;
/**
 * 页面重新载入（F5）以后第一次记：窗口历史里这一页前后还有工作台的几条（Navigation API 的 entries，同一个工作台的地址），先算进这个标签，
 * 只有地址（它们的 state 读不到：走到那里时和地址栏里打开的一样，从开头开始）；这一条是 entry。补了 true
 */
function seedHistory(tab: string, entry: HistoryEntry) {
  if (seeded) return false;
  seeded = true;
  const api = navigationApi();
  const now = api?.currentEntry;
  if (!api || !now) return false;
  const all = api.entries();
  const at = all.findIndex(item => item.key === now.key);
  if (at < 0 || all.length < 2) return false;
  const stub = (item: NavigationEntryLike): HistoryEntry | null => {
    const url = urlOf(item.url);
    return url === null ? null : { state: null, url, target: null };
  };
  const before: HistoryEntry[] = [];
  for (let i = at - 1; i >= 0; i -= 1) { const one = stub(all[i]); if (!one) break; before.unshift(one); }
  const after: HistoryEntry[] = [];
  for (let i = at + 1; i < all.length; i += 1) { const one = stub(all[i]); if (!one) break; after.push(one); }
  if (!before.length && !after.length) return false;
  tabHistory.seed(tab, [...before, entry, ...after], before.length);
  return true;
}

/** 两步显示的是不是同一个文件的同一种视图（标签去重的身份 identityOf，加上视图）：文件挪过、键变了也算 */
const sameShown = (a: TabTarget | null, b: TabTarget) => Boolean(a) && identityOf(a!) === identityOf(b) && (a!.face ?? null) === (b.face ?? null);

/** writeHistory 的那一步写进活动标签的几步，窗口的这一条跟着它（showStep） */
function putTabStep(target: Current, state: Record<string, unknown>, url: string, push: boolean, keeps: ((old: EntryState) => boolean) | null, switched: Switched | null) {
  const tab = docTabs.store.get().active;
  if (!tab) return;
  const entry: HistoryEntry = { state, url, target };
  if (seedHistory(tab, entry)) return showStep(tab, false);
  const own = tabHistory.current(tab);
  // 离开 id 那个标签现在的那一步：记下读者在哪里（页内跳转回来时用，和浏览器版窗口历史的那一条一样）
  const leave = (id: string) => tabHistory.update(id, old => ({ ...(old ?? {}), view: readerPlace() }));
  if (switched) {
    if (switched.from && switched.from !== tab) leave(switched.from);
    // 新开的标签：它的第一步。换到的标签显示的是它这个文件的另一种视图（源码、原文）：它里面加一步；同一个文件挪了地方（键变了）：换掉这一步
    if (!own || !sameShown(own.target, target)) tabHistory.push(tab, entry);
    else if (!sameTarget(own.target, target)) tabHistory.replace(tab, keeps?.(own.state as EntryState) ? { ...own, url, target } : entry);
    return showStep(tab, false);
  }
  if (push) {
    leave(tab);
    tabHistory.push(tab, entry);
    return showStep(tab, true);
  }
  tabHistory.replace(tab, own && keeps?.(own.state as EntryState) ? { state: own.state ? { ...own.state } : null, url, target } : entry);
  showStep(tab, false);
}

/** 活动标签里返回（-1）、前进（1）一步（菜单的「返回」「前进」和它们的快捷键、鼠标的后退前进键：desktopNav.ts goStep）；没有可去的地方 false */
export function stepTab(step: -1 | 1): boolean {
  const tab = docTabs.store.get().active;
  const next = tab ? tabHistory.peek(tab, step) : null;
  if (!tab || !next) return false;
  takeStep(tab, step, next);
  return true;
}

/**
 * tab 走到 next 那一步：窗口的这一条换成它，再像 popstate 到那一条一样办（followAddress：页内的一步在页面里走，别的页回到读者离开时那里）。
 * 那一页开在别的标签里（同一个文件一个标签）：换到那个标签，这个标签的几步不动
 */
function takeStep(tab: string, step: number, next: HistoryEntry) {
  const shown = next.target;
  const other = shown ? docTabs.store.get().tabs.find(item => item.id !== tab && identityOf(item.target) === identityOf(shown)) : undefined;
  if (other) {
    showStep(tab, false);
    void switchTab(other.id);
    return;
  }
  tabHistory.move(tab, step);
  showStep(tab, false);
  void followAddress(next.state as EntryState, true);
}

/** Chromium 自己走过的那一条窗口历史（它的 key）：它的 popstate、hashchange 已经翻译成活动标签的一步，不再办 */
let translated: string | null = null;
/**
 * 窗口的历史变了，不是自己写的（currententrychange）：
 * - traverse：Chromium 自己走的（鼠标的后退前进键落在接不住的框里，测试的 goBack）：翻译成活动标签往那个方向的一步，没有可去的就把窗口的这一条换回它现在的那一步；
 * - push：地址栏换了地址（外壳从系统打开文件时只换 #，脚本改 location.hash）：活动标签里加一步，地址还没认出来（state null），
 *   随后的 popstate、hashchange 照旧打开它（followAddress），打开时这一步换成它（writeHistory 的 replace）
 */
function windowMoved(event: Event) {
  if (writing || !historyByTab()) return;
  const now = navigationApi()?.currentEntry;
  const tab = docTabs.store.get().active;
  const { navigationType, from } = event as Event & { navigationType?: string | null; from?: NavigationEntryLike | null };
  if (!now) return;
  if (navigationType === 'traverse') {
    translated = now.key;
    const step = Math.sign(now.index - (from?.index ?? now.index));
    const next = tab && step ? tabHistory.peek(tab, step) : null;
    if (tab && next) takeStep(tab, step, next);
    else if (tab) showStep(tab, false);
    return;
  }
  if (navigationType === 'push') {
    translated = null;
    if (tab) tabHistory.push(tab, { state: null, url: urlOf(location.href) ?? location.hash, target: null });
  }
}
navigationApi()?.addEventListener('currententrychange', windowMoved);
/** 这一次 popstate、hashchange 已经翻译过了（windowMoved） */
const wasTranslated = () => translated !== null && historyByTab() && navigationApi()?.currentEntry?.key === translated;

/**
 * 报告页里的链接去了本页的一个块（jump，在页面跳过去之前发来）：离开的这条历史记下读者在的地方（view，页面给的 place），
 * 新加的一条记块，地址栏还是这份文档的链接。已经在跳到这个块的那一条上（又点了同一个链接）就不加，和浏览器对同一个地址一样。
 * 桌面版里记进活动标签的几步
 */
export function stepWithin(slug: string, block: string, place: PageSpot) {
  if (currentDocument() !== slug) return;
  if (historyByTab()) {
    const tab = docTabs.store.get().active;
    const own = tab ? tabHistory.current(tab)?.state : null;
    if (!tab || (own?.slug === slug && own?.block === block)) return;
    tabHistory.update(tab, old => ({ ...(old ?? {}), slug, view: place }));
    tabHistory.push(tab, { state: { slug, block }, url: `#${compactAddress(slug)}`, target: { kind: 'document', slug } });
    showStep(tab, true);
    return;
  }
  const state = history.state ?? {};
  if (state.slug === slug && state.block === block) return;
  try {
    history.replaceState({ ...state, slug, view: place }, '');
    history.pushState({ slug, block }, '', `#${compactAddress(slug)}`);
  } catch { /* 沙箱环境不支持 */ }
}

/**
 * 另开一个完整的工作台显示 target，地址是它的（hashOf）：浏览器版是浏览器的新标签页（顶栏右上角 ··· 里的「在新标签页打开」；标签的右键里原来也有，2026-12-17 的视觉检查拿掉了，
 * 侧栏、搜索结果的 Ctrl/⌘+点击和中键从用户 2026-12-17 第 55 条起开这个窗口的标签，不再到这里）；桌面版里外壳开一个新窗口（菜单上叫「在新窗口中打开」，
 * state/tabOpen.ts openInWindow）。
 * 浏览器版带 noopener（2026-12-17 web-split 的评审）：不带的话 Chrome 把开它的那个标签页的 sessionStorage 整份复制过去，里面有编辑页的标签 id
 * （editor.mjs 的 gallery-edit:tab，崩溃缓冲按它分槽）、这个窗口的标签和分屏（tabSession.ts），新标签页里同一份文档的编辑页就会把原标签页还没提交的字
 * 当成自己上次留下的发出去。带 noopener 的新标签页从空的 sessionStorage 起，相对的 # 地址照样能开；返回值本来就不用。
 * 桌面版（0.5.2，规格 03 §4「不要复制整份 sessionStorage」）：外壳有 galleryDesktop.openWindow 时请主进程新开一个主窗口载入这个地址
 * （不经 window.open，没有 opener，新窗口的 sessionStorage 是空的）；外壳说没开成时提示一句。外壳比工作台旧、没有它时照旧 window.open
 * 不带 noopener（外壳的 setWindowOpenHandler 和 did-create-window 对 noopener 的窗口怎么样没在 Electron 里验过）
 */
export const openInBrowserTab = (target: Current) => {
  const desktop = (window as Window & { galleryDesktop?: { openWindow?: (address: string) => Promise<unknown> } }).galleryDesktop;
  if (desktop && typeof desktop === 'object' && typeof desktop.openWindow === 'function') {
    const said = () => { toast(t('没能打开{0}。', t('新窗口')), { tone: 'error', duration: 6000 }); };
    try {
      void Promise.resolve(desktop.openWindow(`${location.origin}${location.pathname}${hashOf(target)}`)).then(opened => { if (opened !== true) said(); }, said);
    } catch { said(); }
  } else if (desktop && typeof desktop === 'object') window.open(hashOf(target), '_blank');
  else window.open(hashOf(target), '_blank', 'noopener');
};

/** 扩展条目上面的几级（从上往下，不含它自己），条目不在列表里时空 */
export function extensionAncestors(key: string, ws: WorkspaceState = workspaceStore.get()) {
  const named = parseExtensionKey(key);
  const extension = named ? ws.extensions.find(item => item.id === named.extension) : undefined;
  if (!named || !extension) return [];
  const walk = (list: typeof extension.entries, above: typeof extension.entries): typeof extension.entries | null => {
    for (const entry of list) {
      if (entry.id === named.entry) return above;
      const inside = walk(entry.children ?? [], [...above, entry]);
      if (inside) return inside;
    }
    return null;
  };
  return walk(extension.entries, []) ?? [];
}

/** 打开扩展条目时，把它上面的几级在侧栏里展开，让它看得见 */
function expandExtensionAncestors(key: string, ws: WorkspaceState) {
  const named = parseExtensionKey(key);
  if (!named) return;
  for (const entry of extensionAncestors(key, ws)) setExpandedKey(`~${named.extension}/${entry.id}`, true);
}

/**
 * 打开时的选项：intent 是在哪个标签里（state/tabs.ts：replace 在活动标签里换，new 开新标签，activate 只换到已经开着的），默认 replace；
 * pane 是在哪一栏（分屏，docs/workbench.md「Split view」）：不给是焦点栏；是另一栏时焦点先换过去（splitNav.ts focusPane），离开的就是那一栏的页面；
 * 没分屏、给的是空着的那个槽时在那里开出第二栏（openToSide 用：原来的那一栏留着、不离开，成了左边的另一栏）
 */
interface GoOptions { push?: boolean; reveal?: boolean; skipGuard?: boolean; fresh?: boolean; intent?: OpenIntent; face?: TabFace | null; pane?: PaneId }

/** 一个目标的视图（文档才有；没有是文档视图） */
const faceIn = (target: Current) => (target.kind === 'document' ? target.face ?? null : null);
/**
 * 分屏时另一栏正显示着 asked（同一个文件、同一种视图）的那一栏（D10：不开第二份，打开它就是换焦点过去）；没有时 null。
 * 同一个文件的另一种视图不算（SV6：照常在焦点栏打开，两种视图并排，同一个标签两栏都显示）
 */
function besideOf(asked: Current): PaneId | null {
  const { other } = splitStore.get();
  if (!other || identityOf(asked) !== identityOf(other.target) || faceIn(asked) !== faceIn(other.target)) return null;
  return other.pane;
}

/**
 * 焦点栏显示的标签另一栏也显示着（同一个文件的两种视图，SV6），要在焦点栏打开别的文件时：开在新标签里（在这个标签里换，另一栏就没了），
 * 这个标签留给另一栏（它的视图随后换成另一栏的：splitNav.ts）。别的时候照 intent
 */
function ownIntent(asked: Current, intent: OpenIntent): OpenIntent {
  const { other } = splitStore.get();
  return intent === 'replace' && other && other.tab === docTabs.store.get().active && identityOf(asked) !== identityOf(other.target) ? 'new' : intent;
}

/**
 * 换到 target（文档、自定义页或扩展的条目）：先发 prepare-close，不等回答就换 current：服务器生成新页面和旧页面保存同时进行（旧页面回答了才移除）；
 * 接连点了几份，最后点的那份算数。点回还显示着的那份（新的还没换上）时不请它离开。返回时旧页面已经回答（leaveReport 总是放行）。
 * fresh：它要去自己的地方（块、搜索到的字、标题），不回到读者上次离开它的地方（recall.ts）。
 * intent：先在窗口的标签里定好（docTabs.open：同一个文件开着的换到那个标签），current 是活动标签的 target；activate 而它没开着时不换、回 false。
 * 分屏（pane，上面 GoOptions）：离开的只有要换的那一栏的页面；另一栏正显示着 asked（同一个文件、同一种视图）时焦点换过去、回 true；
 * 显示着的文件的另一种视图开到另一个槽里时两种视图并排（SV6 的 sideBySide）
 */
async function goTo(asked: Current, { push = true, reveal = true, skipGuard = false, fresh = false, intent = 'replace', pane }: GoOptions = {},
  layout?: Pick<SplitState, 'left' | 'ratio' | 'folded'>): Promise<boolean> {
  // 双击要用的那一次换页（openOwnTab）只认紧挨着它的：别的打开都把它忘掉，下面在活动标签里换了页时重新记
  replaced = null;
  if (!there(workspaceStore.get(), asked) && !keptGone(asked)) return false;
  // 在右侧打开（Alt+点击、快速打开的 Alt+Enter；分屏 SV5）：分屏的动作（splitNav.ts openToSide，它再经 openInPane 带着 pane 回到这里）；桌面版、浏览器版一样
  if (intent === 'side') return openToSide(asked, { fresh });
  if (intent === 'right') return openToRight(asked, { fresh }); // 「向右分屏…」里选的：总在右边那一栏
  restoredFresh = false;
  const split = splitStore.get();
  const paired = pairedSourcePane();
  const shown = navStore.get().current;
  if (paired && shown && identityOf(asked) !== identityOf(shown)) {
    // 同一文件并排只占一个标签。开别的时把这个标签留给原文，交接没成就还留在源码。
    if (intent === 'activate' || !(await closeSide(paired))) return false;
    if (!pane) return goTo(asked, { push, reveal, skipGuard, fresh, intent: 'new' });
    // 拖放的蓝框和「在左/右侧打开」指定的是屏幕上的一侧。新文件复用源码腾出的槽，
    // 放在指定的一侧，原文的页面留在自己的槽里，分隔线不动。焦点先前在哪一栏都一样。
    return goTo(asked, { push, reveal, skipGuard, fresh, intent: 'new', pane: paired }, {
      left: pane === split.left ? paired : otherSlot(paired), ratio: split.ratio, folded: split.folded,
    });
  }
  // 也拦住已经打开的菜单、拖放和快捷键。多标签仍可在自己的标签里切换视图。
  if (pane && pane !== split.focus && blocksPairedView(shown, asked)) return false;
  const beside = besideOf(asked);
  // 另一栏开着这个文件的另一种视图：切到它自己的标签再换视图，不能让两栏共用一个多标签中的标签。
  const switchThere = !paired && split.other && faceChange(split.other.target, asked);
  if (split.other && (beside || switchThere || pane === split.other.pane) && focusPane(split.other.pane)) {
    keysTo(split.other.pane);
    if (beside) {
      if (reveal && asked.kind === 'document') revealFolderEntry(asked.slug);
      setMobileOpen(false);
      return true;
    }
  }
  // 同一个文件的另一种视图开到旁边（SV6，openToSide）：显示着的那一页留着、照旧写，新的一页在另一个槽里由它的闸门定能不能写
  // （源码、原文在文档视图、表格开着时只读：src/shared/handover.mjs draftsGate），不交接；同一个标签两栏都显示，地址不加一步
  const shownNow = navStore.get().current;
  const sideBySide = Boolean(pane && !split.other && pane !== split.focus && shownNow && identityOf(shownNow) === identityOf(asked) && faceIn(shownNow) !== faceIn(asked));
  // 同一个文件换视图（B2）：先交接，说不换时停在这里（state/handoff.ts）
  if (!skipGuard && !sideBySide && faceChange(navStore.get().current, asked)) {
    const move = docTabs.begin();
    if (!(await handFace(navStore.get().current!, asked)) || !docTabs.latest(move)) return false;
  }
  const cur = navStore.get();
  const before = docTabs.store.get().active;
  const beforeTitle = docTabs.active()?.title ?? '';
  const tab = docTabs.open(asked, ownIntent(asked, intent));
  if (!tab) return false;
  docTabs.begin();
  // 在活动标签里换了一页（侧栏的单击；双击的第一下就是它）：记下换之前那一页，紧接着的双击（openOwnTab）把标签还给它
  if (intent === 'replace' && tab.id === before && cur.current && identityOf(cur.current) !== identityOf(tab.target) && !pane) {
    replaced = { tab: tab.id, back: { ...cur.current }, title: beforeTitle, shown: identityOf(tab.target), at: Date.now() };
  }
  const target: Current = tab.target;
  // 没分屏、要在另一个槽里打开（openToSide）：原来的那一栏留着，成了左边的另一栏；焦点栏是新的那一个，它没有页面要离开。
  // 每栏自己的标签（第 88 条，split.ts groupOf）：原来的标签都留在原来那一栏（other.tabs），新开的那一栏只有开出来的这一个（同一个文件的另一种视图时就是它）
  const single = splitStore.get();
  const opening = pane && !single.other && pane !== single.focus && before && (tab.id !== before || sideBySide) && cur.current ? pane : null;
  if (opening) {
    const kept = docTabs.store.get().tabs.map(item => item.id).filter(id => id !== tab.id || sideBySide);
    splitStore.set({
      focus: opening, other: { pane: single.focus, tab: before!, target: { ...cur.current! }, ...(kept.length > 1 ? { tabs: kept } : {}) },
      ...(layout ?? { left: single.focus, ratio: DEFAULT_RATIO, folded: false }),
    });
  }
  const shownKey = tabKey(target);
  const leaving = !opening && cur.current && !same(cur.current, target) && !skipGuard && sessionStore.get().slug !== shownKey ? leaveReport() : null;
  // 离开的那一页（它的标签还开着时，标签条上记下没全写进文件的回执：state/tabs.ts noteLeft）
  const leftKey = leaving ? sessionStore.get().slug : null;
  const revealing = reveal && target.kind !== 'page' && target.kind !== 'extension';
  if (revealing) revealFolderEntry(target.slug);
  if (target.kind === 'extension') expandExtensionAncestors(target.slug, workspaceStore.get());
  const latest = navStore.get();
  arrive(shownKey, fresh);
  navStore.set({ current: target, revealNonce: revealing ? latest.revealNonce + 1 : latest.revealNonce });
  setMobileOpen(false);
  writeHistory(target, push && !sideBySide && !same(cur.current, target), tab.id !== before ? { from: before } : null);
  // 焦点栏的会话最后换（writeHistory 记读者在离开的标签的哪里时，读的还是原来那一栏的页面）
  if (opening) {
    focusSession(opening);
    keysTo(opening);
  }
  if (leaving) {
    const receipt = await leaving;
    faceLeft(cur.current, target, receipt);
    if (leftKey) docTabs.noteLeft(leftKey, receipt.outcome);
  }
  return true;
}

/**
 * 从文档视图换到同一份文档的源码、原文视图（A5：顶栏的开关，地址、后退前进也一样）时，文档页的回执（B1）说它有字既没写进文件、这个浏览器也没能留下
 * （unstored，不带原因：编辑页的崩溃缓冲写不进浏览器，存储满了或被禁用）：提示一句。留在这台电脑上的由源码页自己说（text-view/unwritten.mjs），
 * 别的原因（纯文本页、表格、网页交回来的字，没及时回答）guard.ts 的 tell 已经说了
 */
function faceLeft(from: Current | null, to: Current, receipt: SaveReceipt) {
  if (receipt.outcome !== 'unstored' || receipt.reason !== '') return;
  if (from?.kind !== 'document' || from.face || to.kind !== 'document' || to.slug !== from.slug || !to.face) return;
  toast(t('文档视图里有字没写进文件，这个浏览器也没能留下它们（存储空间满了，或被禁用）。'), { tone: 'error', duration: 8000 });
}

/** 打开文件夹里的一篇文档（条目 ~fp-<文件夹 id>/<文件 id>） */
export const openReport = (slug: string, options: GoOptions = {}) => goTo(entry(slug, options.face ?? null), options);

/** 打开扩展提供的条目（侧栏里扩展那一栏的行、地址 #~<扩展 id>/<条目 id>）：内容区里显示它的网页 */
export const openExtensionEntry = (key: string, options: Omit<GoOptions, 'reveal' | 'fresh'> = {}) => goTo({ kind: 'extension', slug: key }, { ...options, reveal: false });

/** 打开自定义页（侧栏里「新建」「搜索」下面那几行、地址 #@<slug>、页面里的链接） */
export const openCustomPage = (slug: string, options: Omit<GoOptions, 'reveal'> = {}) => goTo({ kind: 'page', slug }, { ...options, reveal: false });

/**
 * 最近一次在活动标签里换页（goTo 的 replace）之前的那一页：哪个标签、换之前显示的（back）和它的标题、换上的是哪个文件（shown，identityOf）、什么时候。
 * 别的打开都把它清掉（goTo 开头），所以它只说紧挨着的那一下单击
 */
let replaced: { tab: string; back: Current; title: string; shown: string; at: number } | null = null;
/** 双击和它的第一下单击最多隔多久（毫秒）：系统的双击间隔可以调到几秒（Windows 最长 5 秒），再久的就不是同一次双击了 */
const DOUBLE_WITHIN = 5000;

/**
 * 双击侧栏的一行（用户 2026-12-17 第 56 条：双击左侧栏里的页面项不是重命名，而是开成一个标签页；像 VS Code，state/tabOpen.ts ownTabOnDoubleClick）：
 * 第一下单击已经把 asked 开在当前标签里（replace），这里把它挪到右边一个新标签（活动的），当前标签回到单击前那一页（docTabs.part：它的标题、读者离开它时的位置）。
 * 显示着的就是 asked，不重新载入、文档区不动，只是标签条多了一个（两个标签起才有标签条）；回到的那一页不显示，换回那个标签时才显示
 * （Markdown 的文档视图在它还没换走时就双击了的，照「Kept pages」留着，换回来不重新载入）。
 * 单击之前 asked 就开在某个标签里（单击换到了那里，或它本来就显示着）：只是换过去（activate 一样），不多开；单击没开它的（正在改名、多选时）开一个新标签
 */
export function openOwnTab(asked: Current): Promise<boolean> {
  const last = replaced;
  replaced = null;
  const shown = docTabs.active();
  const ws = workspaceStore.get();
  if (last && shown && shown.id === last.tab && last.shown === identityOf(asked) && identityOf(shown.target) === last.shown && Date.now() - last.at < DOUBLE_WITHIN && there(ws, last.back)) {
    const made = docTabs.part(shown.id, { target: last.back, title: last.title, view: leftView(tabKey(last.back)) });
    if (made) {
      partSteps(shown.id, made.id, last.back);
      return Promise.resolve(true);
    }
  }
  if (docTabs.tabOf(asked)) return goTo(asked, { intent: 'activate', reveal: false });
  return goTo(asked, { intent: 'new', reveal: false });
}

/**
 * 双击拆出来的标签的返回、前进（桌面版，historyByTab）：单击在原来的标签 from 里加了显示着的这一步，它挪给新标签 made（它的第一步），
 * from 退回它前面那一步（back 那一页，离开时记下的读者位置在它的 state 里）；前面没有那一步（这一次载入以后的第一步）时换成 back 的一步。
 * 浏览器版的返回、前进是窗口的一条历史，不用动：后退回到 back，它开在 from 里，换到那个标签
 */
function partSteps(from: string, made: string, back: Current) {
  if (!historyByTab()) return;
  const own = tabHistory.list(from);
  const now = own?.list[own.at];
  if (!own || !now) return;
  tabHistory.seed(made, [now], 0);
  const before = own.list[own.at - 1];
  if (before && sameShown(before.target, back)) tabHistory.seed(from, own.list.slice(0, own.at), own.at - 1);
  else tabHistory.replace(from, { state: stepState(back), url: hashOf(back), target: { ...back } });
  showStep(made, false);
}

/**
 * 分屏的打开（state/splitNav.ts openToSide）：asked 在 pane 那一栏里打开（goTo 的 pane）；打不开的（不在、不在列表里）false，分屏不变
 */
export const openInPane = (asked: Current, pane: PaneId, { intent = 'replace', fresh = false }: { intent?: OpenIntent; fresh?: boolean } = {}): Promise<boolean> =>
  goTo(asked, { pane, intent, fresh, reveal: asked.kind === 'document' });

/**
 * 换到窗口里的标签 id（标签条、Ctrl+Tab）：和别的打开一样经 goTo，回到读者离开它时那里（它记着的，不过期）。它没了、打不开时 false。
 * 分屏时它正显示在另一栏（折叠了、看不见的也是）：只换焦点过去（focusPane）
 */
export function switchTab(id: string): Promise<boolean> {
  const tab = docTabs.store.get().tabs.find(item => item.id === id);
  if (!tab) return Promise.resolve(false);
  const { other } = splitStore.get();
  if (other?.tab === id && docTabs.store.get().active !== id) {
    const moved = focusPane(other.pane);
    if (moved) keysTo(other.pane);
    return Promise.resolve(moved);
  }
  return goTo(tab.target, { intent: 'activate', reveal: tab.target.kind === 'document' });
}

/**
 * 分屏换焦点（state/splitNav.ts focusPane、openToSide）：current 换成焦点栏显示着的目标，不离开、不载入（两栏的页面都显示着），地址跟着换，
 * 不加历史：from 是换焦点之前的活动标签（换了标签时窗口的这一条换成新的活动标签现在的那一步，和 goTo 换标签一样；同一个标签的两种视图时 null，
 * 换掉这一条）。读者在离开的那个标签的哪里，在换焦点会话（focusSession）之前记，读的还是原来那一栏的页面
 */
export function showFocused(target: Current, from: string | null) {
  navStore.set({ current: target, revealNonce: navStore.get().revealNonce });
  writeHistory(target, false, from ? { from } : null);
}

/**
 * 地址（hash）开着的是文件夹 from 里的一篇时，换成文件夹 to 里同一个链接的（FA4：单独打开的文件所在的文件夹加进来，它成了那个文件夹里的一篇，文件 id 和链接
 * 不变：workspace/commands.ts addLooseFolder）。只换地址栏、不走 hashchange：from 接着从列表里没了，ensureCurrent 照地址打开它（那一层侧栏还没读到时
 * learnFolderAddress 先单独读它）。开着两个以上标签时标签自己跟过去（state/tabFiles.ts）。换了返回新的地址（hash），没换 null
 */
export function moveAddress(from: string, to: string): string | null {
  const prefix = `#~${from}/`;
  const expanded = '#' + expandAddress(rawHash());
  if (from === to || !expanded.startsWith(prefix)) return null;
  const moved = `#~${to}/${expanded.slice(prefix.length)}`;
  history.replaceState(history.state, '', `${location.pathname}${location.search}${moved}`);
  return location.hash;
}

/**
 * 标签开着的文件换了条目（TB7，state/tabFiles.ts：服务器说 from 的文件现在是 to）：标签的键换成 to（state/tabs.ts follow）；活动的那个变了时
 * 照常换过去（显示着的那页照常离开，地址换成新的，不加历史）
 */
export async function followTab(from: string, to: string) {
  docTabs.follow(from, to);
  const active = docTabs.active();
  if (!active || same(active.target, navStore.get().current)) return;
  if (!(await goTo(active.target, { intent: 'activate', push: false, reveal: false }))) navStore.set({ current: active.target, revealNonce: navStore.get().revealNonce });
}

/**
 * 标签条上拖动排顺序（TabBar.tsx）：标签 id 挪到 before 的前面（null：最后），活动的不变、正文不换；顺序跟着进 Ctrl+Tab 的循环和留到下一次的标签
 * （state/tabSession.ts 跟着 store 存）。挪了 true
 */
export const moveTab = (id: string, before: string | null) => docTabs.move(id, before);

/**
 * 按位置换到后一个（1）或前一个（-1）标签，两头接上；不到两个标签时 false。两栏并排时只在焦点栏自己的标签里转（第 88 条：每栏一条标签条，
 * split.ts groupOf）；折叠成一栏时照旧所有标签（看得见的那一条标签条上就是所有标签）
 */
export function cycleTab(step: 1 | -1): Promise<boolean> {
  const split = splitStore.get();
  if (split.other && !split.folded) {
    const state = docTabs.store.get();
    const mine = groupOf(split, state, split.focus);
    if (mine.length < 2) return Promise.resolve(false);
    const at = Math.max(0, mine.indexOf(state.active ?? ''));
    return switchTab(mine[(((at + step) % mine.length) + mine.length) % mine.length]);
  }
  const tab = docTabs.cycle(step);
  return tab ? switchTab(tab.id) : Promise.resolve(false);
}

/** 标签 id 现在的样子，关掉以后能照样打开（state/closedTabs.ts）：第几个、分屏时在哪一侧、读者在它的哪里、它自己的返回和前进。没有它时 null */
function tabNow(id: string): ClosedTab | null {
  const { tabs, active } = docTabs.store.get();
  const at = tabs.findIndex(tab => tab.id === id);
  if (at < 0) return null;
  const { target, title, view } = tabs[at];
  const split = splitStore.get();
  const pane = paneOfTab(split, id, active);
  return {
    target, title, at,
    view: (pane && viewIn(pane) as ClosedTab['view']) ?? view,
    side: split.other ? (groupOfTab(split, id, active) === split.left ? 'left' : 'right') : null,
    steps: tabHistory.list(id),
  };
}

/**
 * 关掉标签 id：关的是活动的，先问它的页面（照关窗口的判断，有字哪里都没存住时问读者一句：state/tabGuard.ts closeGuarded），
 * 再换到它旁边的（右边的，没有时左边的：显示着的那页照常先离开），换过去了才拿掉它；只剩一个标签时不关
 * （窗口留一个标签：单标签时关的是窗口，桌面版的 Ctrl+W）。关掉了 true；读者点了「取消」false。
 * 分屏时它显示在哪一栏、那一栏只有它这一个标签，那一栏就收起（closeSide，state/splitNav.ts：那一栏的页面照常离开），另一栏变成单栏；
 * 那一栏还有别的标签（每栏自己的标签，第 88 条）时换到那一栏里它旁边的：它显示在不是焦点的那一栏时先把焦点给那一栏（点那一栏顶栏上的 × 时已经是了）。
 * 关掉了的记下来，能重新打开（state/reopenTab.ts）；moved：它移到了另一个窗口（state/windowHandoff.ts），不算关掉
 */
export async function closeTab(id: string, { moved = false }: { moved?: boolean } = {}): Promise<boolean> {
  const was = moved ? null : tabNow(id);
  const split = splitStore.get();
  if (split.other && !split.folded && split.other.tab === id && docTabs.store.get().active !== id && groupOf(split, docTabs.store.get(), split.other.pane).length > 1) {
    const to = split.other.pane;
    if (focusPane(to)) keysTo(to);
  }
  const closed = await closeGuarded(id, { switchTo: switchTab, closeSide, reopen: tab => void goTo(tab.target, { intent: 'new', reveal: tab.target.kind === 'document' }) });
  if (closed && was) closedTabs.put(was);
  return closed;
}

/**
 * 关闭其他标签页（标签的右键菜单，分屏 SV5、计划 D15）：留下 id 这一个，别的一个一个按关一个标签的规矩关（closeTab：问它的页面，该问读者的问），
 * 读者点了「取消」就停在这里，关掉了的不恢复。活动的最后关（先关的都是离开了的，不载入任何页面；最后这一个照关活动标签问页面、换到留下的这一个）；
 * 离开时有字哪里都没存住的（标签上的红点）先问一句（和关活动标签同一段话），别的不问：关的不是显示着的标签直接关，和单个关一样。返回关掉了几个。
 * 两栏并排时只关它那一栏的标签条上的（每栏自己的标签，第 88 条：split.ts groupOfTab、groupOf），另一栏的不动
 */
export async function closeOtherTabs(id: string): Promise<number> {
  const { tabs, active } = docTabs.store.get();
  if (!tabs.some(tab => tab.id === id)) return 0;
  const split = splitStore.get();
  const mine = split.other && !split.folded ? new Set(groupOf(split, docTabs.store.get(), groupOfTab(split, id, active))) : null;
  const others = tabs.filter(tab => tab.id !== id && (!mine || mine.has(tab.id))).sort((a, b) => Number(a.id === active) - Number(b.id === active));
  let closed = 0;
  for (const tab of others) {
    const now = docTabs.store.get().tabs.find(each => each.id === tab.id);
    if (!now) continue;
    if (now.left === 'unstored' && !(await confirmClose('lost'))) break;
    if (!(await closeTab(tab.id))) break;
    closed += 1;
  }
  return closed;
}

/** 正在办的地址（未展开的 hash，含视图和行号）：popstate 和 hashchange 都会报告同一次导航，只办一次 */
let arriving: string | null = null;

/** 这份文档连上以后请它定位到块（页面画好才定位，块在折叠块、选项卡、详情卡片里也打开）；地址栏里是块的地址的，定位完换成标题 */
async function revealBlock(slug: string, block: string) {
  const hash = rawHash();
  arriving = hash;
  const pane = focusedPane(); // 打开它的那一栏（SV8：等的时候焦点换到分屏的另一栏，定位的还是这一栏）
  if ((await waitForPane(pane, s => s.slug === slug && s.connected && !s.reloading, 8000)) && can('reveal-block', paneState(pane))) await bindPane(pane).command('reveal-block', { block });
  if (arriving === hash) arriving = null;
  if (currentDocument() === slug && readHash().includes('/')) writeHistory({ kind: 'document', slug }, false);
}

/** 找不到的文档：回收区里有的是删除了（按条目或页面 id），别的是地址不对；自定义页（@<slug>）按回收区里自定义页的 slug */
function sayGone(name: string) {
  const page = pageOfHash(name);
  const trash = workspaceStore.get().trash;
  const binned = page !== null ? trash.some(entry => entry.kind === 'page' && entry.slug === page) : inTrash(trash.filter(entry => entry.kind !== 'page'), name);
  toast(binned ? t('这个页面已删除。') : t('没有找到这个页面。'));
}

/**
 * 地址栏里找不到文档时只提示文件夹里的文档地址（八位、十六位或 #~fp-…/…）。旧工作区前缀 #~ws-…/… 静默回到首页。
 */
const isFolderAddress = (hash: string) => isShortFolderLink(hash) || isFolderId(PROJECT_HASH.exec(hash)?.[1]);

const placeOf = (place: Exclude<PagePlace, { file: string }>) => {
  if ('hash' in place) return addressOf(place.hash);
  const slug = pageOfLink(currentLinks(), place.target);
  return slug ? { slug, block: place.block ?? null } : null;
};

/**
 * 报告页里的链接要去的文档（openReport 处理没保存的文字）和块，或自定义页（#@<slug>）；先重新读一次列表：文档可能是别处刚建的，也可能刚被删除。
 * intent：页面说按着 Ctrl、⌘ 或中键点的（会话 open 的 tab，桌面版，TB3：state/tabOpen.ts；浏览器版的页面不说，照旧自己开浏览器标签页）是 new，在新标签里开
 */
export async function openPage(place: PagePlace, intent: OpenIntent = 'replace'): Promise<void> {
  // 文件夹里的一个文件（媒体查看 P7：Markdown 里指向图片、PDF、音视频的相对链接）：它的文件视图
  if ('file' in place) {
    if (!(await openFileInfo(place.folder, place.file, { intent }))) toast(t('没有找到这个页面。'));
    return;
  }
  // 另一个已登记文件夹里的文档（3e：home 的页面上卡片里的一行）：到那个文件夹里打开
  if ('target' in place && place.folder && isFolderId(place.folder)) return openDraftPlace(`~${place.folder}/${place.target}`, place, intent);
  const move = docTabs.begin();
  await refreshWorkspace();
  if (!docTabs.latest(move)) return;
  // 新登记的文件夹可能刚刚才出现在列表里。用刷新后的列表展开短链接。
  const destination = 'hash' in place && isFolderAddress(place.hash) ? splitDocumentHash(place.hash) : null;
  if (destination) place = { hash: expandAddress(destination.hash) };
  const page = 'hash' in place ? pageOfHash(place.hash) : null;
  if (page !== null) {
    if (!(await openCustomPage(page, { intent }))) sayGone(pageKey(page));
    return;
  }
  // 扩展的条目（#~<扩展 id>/<条目 id>：文档里写着它在工作台的地址）：打开它；没有这一条、它没有网址时说找不到，页面不动
  if ('hash' in place && parseExtensionKey(place.hash)) {
    if (!(await openExtensionEntry(place.hash, { intent }))) toast(t('没有找到这个页面。'));
    return;
  }
  // 一个文件的地址（#~fp-<文件夹 id>?file=<路径>，单独查看的 #~pv-<id>：桌面版打开的图片、PDF、音视频，媒体查看 P7）：它的文件视图
  const file = 'hash' in place ? fileOfHash(place.hash) : null;
  if (file !== null) {
    if (!(await goTo({ kind: 'file', slug: file }, { intent, reveal: false }))) toast(t('没有找到这个页面。'));
    return;
  }
  let found = placeOf(place);
  // 本地文件夹里一篇侧栏还没读到的文档（#~fp-<文件夹 id>/<链接>[/<块>]，页面里写着它在工作台的地址，5a-L）：先单独读它（state/folders.ts），读到了地址就认得了
  if (!found && 'hash' in place && (await learnFolderAddress(place.hash))) {
    if (!docTabs.latest(move)) return;
    found = placeOf(place);
  }
  if (!found) { sayGone('hash' in place ? place.hash : place.target); return; }
  const face = found.block ? null : destination?.face;
  if (!(await openReport(found.slug, { face, fresh: Boolean(found.block || destination?.line), intent }))) return;
  if (found.block) await revealBlock(found.slug, found.block);
  else if (destination?.line) await revealLine(found.slug, destination.line);
}

/**
 * 文件夹里的文档的页面里点了链接（open）：它说的是它自己文件夹里的文档（文件 id 或那里的地址），或另一个文件夹的（folder）。
 * 读到了那一篇（~fp-<文件夹 id>/<文件 id>）就打开它；没有时说一句。intent 和 openPage 的一样
 */
export async function openDraftPlace(entry: string, place: PagePlace, intent: OpenIntent = 'replace'): Promise<void> {
  const parts = draftParts(entry);
  if (!parts) return;
  // 文件夹里的一个文件（媒体查看 P7）：没说哪个文件夹的，是这一页的文件夹的
  if ('file' in place) return openPage({ file: place.file, folder: place.folder || parts.ws }, intent);
  // 页面说的是另一个文件夹的文档（3e：folder 是那个文件夹的项目 id；"" 是以前 home 工作区的，按地址找）：到那里找
  const ws = 'target' in place && typeof place.folder === 'string' ? place.folder : parts.ws;
  if (ws === '' && 'target' in place) return openPage({ target: place.target, block: place.block ?? null }, intent);
  // 本地文件夹的页面里写着的工作台地址（#~fp-<文件夹 id>/<链接>[/<块>]，5a-L）已经是完整的地址（哪个文件夹的哪一篇），不再接在这一页的文件夹后面：
  // 和地址栏里的一样读，读不到时说（sayGone）
  if ('hash' in place && isFolderAddress(place.hash)) return openPage({ hash: place.hash }, intent);
  // 扩展的条目（#~<扩展 id>/<条目 id>，5a-T）：不是哪个文件夹、哪个工作区的文档，和工作台里写着它的链接一样打开（openPage：有网址的打开，没有的说找不到）
  if ('hash' in place && !PROJECT_HASH.test(place.hash) && parseExtensionKey(place.hash)) return openPage({ hash: place.hash }, intent);
  const move = docTabs.begin();
  await refreshWorkspace();
  if (!docTabs.latest(move)) return;
  const hash = 'hash' in place ? place.hash : null;
  const target = 'target' in place ? { key: `~${ws}/${place.target}`, block: place.block ?? null } : null;
  // 本地文件夹的页面里的链接指着同一个文件夹里侧栏还没读到的一篇（docs/folders.md「Links」）：先单独读它
  if (target && isFolderId(ws)) {
    await learnFolderDoc(ws, target.key.slice(target.key.indexOf('/') + 1));
    if (!docTabs.latest(move)) return;
  }
  const found = target
    ? (workspaceStore.get().reports[target.key] ? { slug: target.key, block: target.block } : null)
    : hash !== null && !hash.startsWith('@') ? addressOf(`~${parts.ws}/${hash}`) : null;
  if (found && (await openReport(found.slug, { fresh: Boolean(found.block), intent }))) {
    if (found.block) await revealBlock(found.slug, found.block);
    return;
  }
  toast(t('找不到这份文档'));
}

/** ensureCurrent 说过找不到的地址（什么都没打开时，列表每变一次都会再来一次；统一文件夹里先说、找到第一篇再打开：只说一次） */
let goneSaid: string | null = null;

/**
 * 读者自己把打开着的这篇移走了（移到回收站，workspace/commands.ts trashFolderEntry）：它从列表里没了的时候照样换到别的一篇，但不说
 * 「没有找到这个页面」。侧栏那一层重新读完可能在删除的提示之后（盘慢、机器忙），那时再说就盖掉了提示和它的撤销
 */
export function goneQuietly() {
  const hash = readHash();
  if (hash) goneSaid = hash;
}

/**
 * 侧栏把打开着的那一行再滚到看得见的地方（SidebarTree.tsx 跟着 revealNonce 滚）：那一行刚画出来时（新建的文件，commands.ts createFolderDoc：
 * 打开它的时候侧栏还没读到它那一行）。还开着 slug 时才滚
 */
export function revealShown(slug: string) {
  const cur = navStore.get();
  if (cur.current?.kind !== 'document' || cur.current.slug !== slug) return;
  navStore.set({ current: cur.current, revealNonce: cur.revealNonce + 1 });
}

/**
 * 打开着的这篇（或它在里面的文件夹）正在移到回收站（tree-place 检查，用户 2026-12-17 第 36 条：点了就有反应）：存好以后（调用的人先 leaveReport）马上换走，
 * 不等服务器和系统回收站的回答，也就不会在侧栏那一层先读到它没了时说「没有找到这个页面」盖掉删除的提示。换到哪和它真没了的时候一样（ensureCurrent：
 * 首页的第一个自定义页，没有就是第一个文件夹里看得见的第一篇；正在移走的几行不算，state/folders.ts firstFolderDoc 跳过它们）。
 * 开着两个以上标签时（TB7）它的标签照旧留着，等它真没了再变灰，这里不动。答一个收尾：ok（删成了）只去掉记号；没删成（出错、问了以后取消）时去掉记号，
 * 还停在换过去的那一篇（读者这期间没自己换走）就换回它
 */
const leaving = new Set<string>();
/** 正在移走的那一篇换走以后，现在显示的是哪一个（找第一篇要等一下时，后来那一次换的也记在这里）：没删成时还是它，才换回来 */
const leftTo = new Map<string, Current | null>();
export function leaveForTrash(slug: string): (ok: boolean) => void {
  leaving.add(slug);
  leftTo.delete(slug);
  ensureCurrent();
  return (ok: boolean) => {
    if (!leaving.delete(slug)) return;
    const to = leftTo.get(slug);
    leftTo.delete(slug);
    if (ok || to === undefined) return;
    if (!workspaceStore.get().reports[slug]) return;
    const now = navStore.get().current;
    if (to === null ? now !== null : !same(now, to)) return;
    void openReport(slug);
  };
}
/**
 * 当前打开的不存在（首次加载、被删除）时，打开 hash 指定的：一个自定义页（#@<slug>）、扩展的条目或一份文档；地址里什么都没有、
 * 或打不开时进侧栏头部的第一个自定义页（有的话）。
 * 侧栏里只有文件夹（5a-P）：没有自定义页、打开着的没了、或者地址打不开时，进第一篇（state/folders.ts firstFolderDoc：第一个文件夹
 * 那一栏里看得见的第一篇），还没找过时先说找不到、去找，找完再来一次；地址里什么都没有、也没有打开着的（新开的工作台）时不自己打开一篇
 */
function ensureCurrent() {
  const ws = workspaceStore.get();
  if (ws.status !== 'ready' || tabsHeld) return;
  const cur = navStore.get();
  // 打开着的正在移到回收站（leaveForTrash）：当它已经不在，换走；地址说的就是它时不按地址找（它还在列表里），也不说找不到
  const quit = cur.current?.kind === 'document' && leaving.has(cur.current.slug) ? cur.current.slug : null;
  if (cur.current && ((!quit && stays(ws, cur.current)) || keptGone(cur.current))) return;
  const rawHash = readHash();
  // 桌面版的小窗口，地址里没有文档、也没打开过什么：外壳备着的那一个（state/spareWindow.ts），空着等它给地址，不打开首页的自定义页；
  // 为拖出来的标签备着的主窗口（waitingWindow）也等着，它的 # 说的那一篇在交来以前只在后台载入
  if (!cur.current && (waitingWindow() || (!rawHash && miniWindow()))) return;
  const hash = quit && hashNames(rawHash, cur.current!) ? '' : rawHash;
  const wantedLine = readLine();
  const asked = pageOfHash(hash);
  // 地址是扩展条目的（#~<扩展 id>/<条目 id>）：条目在就打开它，不在就说一声（打开着的条目被扩展移除了，是「已被扩展移除」）
  const named = asked === null && parseExtensionKey(hash) !== null;
  const file = asked === null && !named ? fileOfHash(hash) : null;
  const address = asked === null && !named && !file ? addressOf(hash) : null;
  // 本地文件夹里一篇侧栏还没读到的文档（#~fp-<文件夹 id>/<链接>）：先单独读它，别的先不打开；读到了列表一变，没读到也再来一次（state/folders.ts）
  if (asked === null && !named && !file && !address && folderAddressWaits(hash)) {
    void learnFolderAddress(hash).then(ensureCurrent);
    return;
  }
  const fromHash: Current | null = asked !== null && pageOf(asked, ws) ? { kind: 'page', slug: asked }
    : named && extensionEntry(hash, ws)?.entry.url ? { kind: 'extension', slug: hash }
    : file && there(ws, { kind: 'file', slug: file }) ? { kind: 'file', slug: file }
    : address ? entry(address.slug, address.block ? null : readFace()) : null;
  // 重启、重新载入后恢复的标签（TB8，state/tabSession.ts）：地址说的就是恢复的活动标签、它打不开时（文件不在了）标签留着，变灰，文档区说它怎么了
  // （TabMissing），不换成首页
  const keptActive = !fromHash && !cur.current ? restoredActive(hash) : null;
  let target: Current | null = fromHash ?? keptActive ?? (firstPage(ws) ? { kind: 'page', slug: firstPage(ws)!.slug } : null);
  // 文件夹里的第一篇（5a-P）：找过的就打开它；没找过时去找，找完再来一次（这一次照样往下：说找不到、拿掉没了的那个）
  if (!target && (hash !== '' || cur.current !== null)) {
    const sought = firstFolderDoc();
    if (sought instanceof Promise) {
      void sought.then(ensureCurrent);
      if (quit) return; // 正在移走的那一篇先留着，找到第一篇再换（不先换成空白）
    } else if (sought && !leaving.has(sought)) target = entry(sought);
  }
  // 打不开地址指的文档、别的也没有可以打开的（侧栏里只有文件夹，它们的文档在各自那一层读到之前不在列表里）：照样说一声（5a-L），只说一次
  if (same(target, cur.current)) {
    if (!target && hash && hash !== goneSaid && asked === null && !named && !address && isFolderAddress(hash)) { goneSaid = hash; sayGone(hash); }
    return;
  }
  if (target?.kind === 'extension') expandExtensionAncestors(target.slug, ws);
  // 这个地址找不到已经说过（找第一篇的那一次）：打开第一篇时不再说一遍，免得盖掉这之间别的提示（比如移至回收区的撤销）
  const said = hash !== '' && hash === goneSaid;
  if (target) goneSaid = null;
  // 分屏时地址说的正显示在另一栏（恢复的分屏里地址是另一栏的）：焦点换过去，不在焦点栏开第二份（docTabs.open 会把它的标签换成活动的，两栏成了同一个，分屏就收了）
  if (target && besideOf(target)) {
    const { other } = splitStore.get();
    if (other && focusPane(other.pane)) { restoredFresh = false; return; }
  }
  // 窗口的标签（state/tabs.ts）：在活动标签里换成它（另一个标签开着它就换到那里）；什么都打不开时拿掉活动标签，还有别的标签就换到它旁边的
  // （只有一个标签时：和以前一样，是它或什么都没有）
  const active = docTabs.store.get().active;
  // 恢复的标签之后第一次打开（地址说的不是恢复的活动标签，比如系统刚打开的文件）：开在新标签里，开着的换过去，恢复的那些不被换掉
  const intent: OpenIntent = restoredFresh ? 'new' : 'replace';
  if (target) restoredFresh = false;
  const shown: Current | null = target ? docTabs.open(target, ownIntent(target, intent))?.target ?? target : active ? docTabs.close(active)?.target ?? null : null;
  const now = docTabs.store.get().active;
  if (quit) leftTo.set(quit, shown);
  navStore.set({ current: shown, revealNonce: cur.revealNonce + 1 });
  if (shown?.kind === 'document' && address?.block) void revealBlock(shown.slug, address.block);
  else if (shown) writeHistory(shown, false, now !== active ? { from: active } : null);
  if (named) {
    // 打开着的条目被扩展移除、第一篇还在找（5a-T）：先说「已被扩展移除」，找到第一篇打开时那一次不再说「没有找到这个页面」盖掉它
    if (target?.kind !== 'extension' && !said) toast(cur.current?.kind === 'extension' ? t('这个条目已被扩展移除') : t('没有找到这个页面。'));
    if (!target) goneSaid = hash;
  } else if (!said && !keptActive && (asked !== null ? !pageOf(asked, ws) : !address && isFolderAddress(hash))) {
    sayGone(hash);
    if (!target) goneSaid = hash;
  }
  // 地址上要的行（?line=，gallery open --line）：打开的就是地址说的那篇时，页面连上以后请它定位（块的地址是文档视图，用不到）
  if (wantedLine && shown?.kind === 'document' && address && !address.block && shown.slug === address.slug) void revealLine(shown.slug, wantedLine);
}
workspaceStore.subscribe(ensureCurrent);
// 关到只剩一个标签、它开着的又不在了（两个以上时留着它，keptGone）：和一个标签时一样换到别的（等这次改标签的那一步做完）
let lone = true;
docTabs.store.subscribe(() => {
  const now = docTabs.store.get().tabs.length <= 1;
  if (now && !lone) queueMicrotask(ensureCurrent);
  lone = now;
});

/** 打开着的文档改了名，或地址栏里是改名前的地址、文件 id：换成现在的链接；块的地址等定位完再换（revealBlock）。自定义页的地址就是 #@<slug> */
function followTitle() {
  const { current } = navStore.get();
  const hash = readHash();
  if (hash === 'settings/extensions' || !current || arriving !== null || !stays(workspaceStore.get(), current)) return;
  if (current.kind === 'page') {
    if (hash !== pageKey(current.slug)) writeHistory(current, false);
    return;
  }
  if (current.kind === 'extension') {
    if (hash !== current.slug) writeHistory(current, false);
    return;
  }
  if (current.kind === 'file') {
    if (hash !== fileHash(current.slug, false)) writeHistory(current, false);
    return;
  }
  // 文件夹里的文档（~fp-<文件夹 id>/<链接>，P2c）：地址里没有块（只有前缀后面那一个 /）时跟着它的链接换：链接是文件名的词，新建的文档起好标题、
  // 文件改名后地址也是新的
  // （只换它自己的地址：同一个文件夹、同一个页面 id；地址栏里是别的文档的地址时那是正要去的地方）
  const own = isFolderDoc(current.slug) ? draftParts(current.slug) : null;
  // 它的页面 id 是文件 id 算出来的（shared/page-links.mjs pageId）；地址也可以就是文件 id 本身
  const blockless = own ? (hash.match(/\//g)?.length ?? 0) === 1 && hash.startsWith(`~${own.ws}/`) && [`-${pageId(own.slug)}`, `/${pageId(own.slug)}`, `/${own.slug}`].some(end => hash.endsWith(end)) : !hash.includes('/');
  const raw = splitDocumentHash(rawHash());
  const nowAmbiguous = own && !raw.hash.includes('/') && shortPageId(raw.hash) === pageId(own.slug) && history.state?.slug === current.slug;
  if ((blockless || nowAmbiguous) && (raw.hash !== compactAddress(current.slug) || raw.face !== (current.face ?? null))) writeHistory(current, false);
}
workspaceStore.subscribe(followTitle);
sessionStore.subscribe(followTitle);

/**
 * 地址变了（前进后退，或地址栏里贴了新的地址）：一次导航 popstate 和 hashchange 都来，后到的那个看到的已经是办好的。
 * 先重新读一次列表（文档可能是别处刚建的，也可能刚被删除，后退到的那份也一样），读的时候 arriving 挡住同一次导航的另一个事件；
 * 后退、前进到别的页面回到读者离开它的地方（recall.ts，和从侧栏回去一样）；没有 state 的一条是在地址栏里打开的地址（或页面脚本改的 hash），
 * 和新打开一样从开头开始（fresh），带块的去那个块
 */
type EntryState = { slug?: string; page?: string; extension?: string; file?: string; block?: string; view?: PageSpot | null; face?: TabFace } | null;

/** 这一条历史是不是当前文档里页内跳转留下的（stepWithin）：地址是这份文档的、不带块，记着块或位置 */
function within(state: EntryState, hash: string) {
  const current = currentDocument();
  if (!current || state?.slug !== current || !(typeof state.block === 'string' || state.view)) return false;
  // 另一个视图的一条（A5：从文档视图换到源码时，离开的那条记着位置）：不是页内的一步，换回那个视图
  if ((state.face ?? null) !== (navStore.get().current?.face ?? null)) return false;
  const address = addressOf(hash);
  return address?.slug === current && !address.block;
}

/**
 * 后退、前进到页内跳转的一条：记着位置的回到那里（光标、详情卡片也回去），只记着块的再跳到块。页面请过重新显示（reloading）时等换上的
 * 新页面（它带着请之前的位置载入，旧页面走了也会被换掉）；等的时候又走了几步，只办最后一步
 */
async function stepTo(state: NonNullable<EntryState>) {
  const move = docTabs.begin();
  const slug = state.slug!;
  // 走这一步的那一栏（SV8：等的时候读者点进了分屏的另一栏，回到位置的还是这一栏的页面，不是另一栏的）
  const pane = focusedPane();
  if (!(await waitForPane(pane, s => s.slug === slug && s.connected && !s.reloading, 8000)) || !docTabs.latest(move) || paneState(pane).slug !== slug) return;
  const here = bindPane(pane);
  if (state.view && here.can('show-place')) await here.command('show-place', { place: state.view });
  else if (typeof state.block === 'string' && here.can('reveal-block')) await here.command('reveal-block', { block: state.block });
}

async function followAddress(state: EntryState, popped = false) {
  if (consumeExtensionSettingsLink()) return;
  const requested = rawHash();
  const { hash: name, line: wantedLine, face: wantedFace } = splitDocumentHash(requested);
  // 页内的一步：popstate 来办；地址上的词不同（中间改过标题）时换成现在的链接（followTitle 留着这一条记的位置），随后的 hashchange 看到的已经是它
  if (within(state, expandAddress(name))) {
    followTitle();
    if (popped) void stepTo(state!);
    return;
  }
  if (requested === arriving) return;
  const move = docTabs.begin();
  arriving = requested;
  await refreshWorkspace();
  // 刚登记的文件夹可能到这时才认得。按刷新后的列表展开短地址，导航是否改变只比地址栏原文。
  const hash = expandAddress(name);
  // 本地文件夹里一篇侧栏还没读到的文档（#~fp-…）：先单独读它（state/folders.ts），读到了地址就认得了。读的时候 arriving 照样挡着 followTitle：
  // 读到的那一篇放进列表，列表一变它就来，打开着的是自定义页（或扩展的条目）时它会把地址写回那一页的，这一步就以为地址又变了、作罢
  // （5a-P：从首页 #@home 换到这样的地址，地址退回 #@home，什么都不打开，也不说）
  if (docTabs.latest(move) && rawHash() === requested && !(popped ? history.state : state)?.slug && !addressOf(hash)) await learnFolderAddress(hash);
  if (arriving === requested) arriving = null;
  if (!docTabs.latest(move) || rawHash() !== requested) return;
  // 读列表的时候又后退、前进到了同一个地址的一条（页内跳转留下的几条地址一样，它的 popstate 被 arriving 挡住了）：按现在这一条办
  if (popped) state = history.state;
  const { current: shown } = navStore.get();
  // 没有 state：不是工作台记下的一步，是在地址栏里打开的地址
  const opened = !state;
  // 自定义页（#@<slug>）：打开它；打不开时说，地址回到打开着的那个
  const page = typeof state?.page === 'string' ? state.page : pageOfHash(hash);
  if (page !== null) {
    if (shown?.kind === 'page' && shown.slug === page) return;
    void openCustomPage(page, { push: false, fresh: opened }).then(ok => {
      if (ok || !shown) return;
      sayGone(pageKey(page));
      writeHistory(shown, true);
    });
    return;
  }
  // 扩展的条目（#~<扩展 id>/<条目 id>）：打开它；打不开时说，地址回到打开着的那个
  const extension = typeof state?.extension === 'string' ? state.extension : parseExtensionKey(hash) ? hash : null;
  if (extension !== null) {
    if (shown?.kind === 'extension' && shown.slug === extension) return;
    void openExtensionEntry(extension, { push: false }).then(ok => {
      if (ok || !shown) return;
      toast(t('没有找到这个页面。'));
      writeHistory(shown, true);
    });
    return;
  }
  // 「全部文件」里一个文件的信息页（#~fp-<文件夹 id>?file=<相对路径>，A4）：打开它；打不开时说，地址回到打开着的那个
  const file = typeof state?.file === 'string' ? state.file : fileOfHash(hash);
  if (file !== null) {
    if (shown?.kind === 'file' && shown.slug === file) return;
    const { id, rel } = fileParts(file);
    void openFileInfo(id, rel, { push: false }).then(ok => {
      if (ok || !shown) return;
      toast(t('没有找到这个页面。'));
      writeHistory(shown, true);
    });
    return;
  }
  const address = addressOf(hash);
  const slug = state?.slug ?? address?.slug ?? hash;
  const block = address?.block ?? null;
  const current = currentEntry();
  // 视图（A5）：这一条记着的，没有 state 时地址上的（带块的地址是文档视图）
  const face = block ? null : state ? (TAB_FACES.includes(state.face as TabFace) ? state.face! : null) : wantedFace;
  if (!slug) return;
  if (slug === current && (navStore.get().current?.face ?? null) === (entry(slug, face).face ?? null)) {
    if (block) void revealBlock(slug, block);
    else {
      followTitle();
      if (wantedLine) void revealLine(slug, wantedLine);
    }
    return;
  }
  void openReport(slug, { push: false, fresh: opened || Boolean(block) || Boolean(wantedLine), face }).then(ok => {
    if (ok && block) void revealBlock(slug, block);
    else if (ok && wantedLine) void revealLine(slug, wantedLine);
    if (ok || !shown) return;
    if (!takeRefused() && isFolderAddress(hash)) sayGone(hash);
    writeHistory(shown, true);
  });
}
// ---------- 重新载入、重启后恢复的标签（TB8，state/tabSession.ts：重新载入两边都有，重启和系统打开的文件只在桌面版） ----------

/** 最多等这么久（毫秒）：外壳没回答也照常打开 */
const HOLD_FOR_TABS = 1500;

/**
 * 换成存下来的标签（state/tabs.ts restore：规范化、另发 id）：窗口里还没有标签时（页面刚载入）；已经有了的不换（等得太久，读者已经打开了别的）。换了 true。
 * 带着分屏的（SavedTabs 的 split，state/split.ts readSplit、splitOf）：焦点栏（槽 a）照活动标签打开，另一栏（槽 b）马上载入它的标签的页面（两栏都在屏幕上；
 * 位置照它记着的，recall.ts 的 tab），比例、左右照存的；焦点在另一栏的（手写的）活动标签换成那一栏的
 */
export function restoreTabs(raw: unknown): boolean {
  if (docTabs.store.get().tabs.length) return false;
  const normal = normalizeTabs(raw);
  if (!normal) return false;
  // 写成存下来的样子再读（太大时去掉的标签、分屏跟着挪的下标：savedOf），restore 读的就是这些标签
  const { split: kept, ...tabs } = savedOf(normal);
  const read = kept ? readSplit(kept, normalizeTabs(tabs)!) : null;
  // 分屏的不进标签（下面另写 splitStore）；焦点在另一栏时活动标签是那一栏的
  if (!docTabs.restore(read ? { ...tabs, active: read.active } : tabs)) return false;
  const split = read ? splitOf(read, docTabs.store.get().tabs) : null;
  if (split) splitStore.set(split);
  restoredFresh = true;
  return true;
}

/** 恢复标签要等 wait（问外壳）：等的时候 ensureCurrent 不打开地址说的（免得先开成一个标签再被换掉），等完（最多 HOLD_FOR_TABS）再来一次 */
export function holdForTabs(wait: Promise<unknown>) {
  tabsHeld = true;
  const done = () => {
    if (!tabsHeld) return;
    tabsHeld = false;
    ensureCurrent();
  };
  void Promise.race([wait.catch(() => {}), new Promise(resolve => setTimeout(resolve, HOLD_FOR_TABS))]).then(done);
}

/** 地址（hash）说的是不是 target：文档按它的文件夹和页面 id（地址上的词只是标签），自定义页、扩展的条目、文件的信息页按键 */
function hashNames(hash: string, target: Current) {
  if (target.kind === 'page') return hash === pageKey(target.slug);
  if (target.kind === 'extension') return hash === target.slug;
  if (target.kind === 'file') {
    // 单独查看的文件（#~pv-<id>）：授权已经没了时地址里读不出名字（grantSlug），按 id 认，这样恢复的标签留着、变灰（TabMissing），不换成首页
    const grant = GRANT_HASH.exec(hash);
    return grant ? fileParts(target.slug).id === grant[1] : fileOfHash(hash) === target.slug;
  }
  const own = draftParts(target.slug);
  if (own && shortPageId(hash) === pageId(own.slug)) {
    const { pageConflicts } = workspaceStore.get();
    return pageConflicts !== null && !pageConflicts?.[pageId(own.slug)];
  }
  const match = PROJECT_HASH.exec(hash);
  if (!own || !match || match[1] !== own.ws) return false;
  const id = pageId(own.slug);
  return match[2] === own.slug || match[2] === id || match[2].endsWith(`-${id}`);
}

/** 恢复的活动标签：还没打开过别的、开着两个以上标签（它打不开时留着，keptGone）、地址说的就是它时它的 target，别的 null */
function restoredActive(hash: string): Current | null {
  if (!restoredFresh) return null;
  const tab = docTabs.active();
  return tab && keptGone(tab.target) && hashNames(hash, tab.target) ? tab.target : null;
}

/**
 * 外壳从系统打开的文件（文件 › 打开文件…、第二次启动、拖进窗口、Finder，desktop/main/open.cjs）：它给的是工作台自己的地址（同源、同一个路径，# 后面是那份文档），
 * 在新标签里打开（已经开着的换过去），和页面里按着 Ctrl 点的链接一样（openPage）；别的地址不认。
 * 地址带着跨窗口的交接（?handoff=<id>，state/windowHandoff.ts：外壳把小窗口的标签交回这个主窗口）：先接下交接（读者的位置），再照样打开，
 * 打开以后它自己说接管了没有
 */
export async function openAddress(address: string): Promise<boolean> {
  let url: URL;
  try { url = new URL(address); } catch { return false; }
  if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash) return false;
  let hash: string;
  try { hash = decodeURIComponent(url.hash.slice(1)); } catch { return false; }
  if (!splitDocumentHash(hash).hash) return false;
  restoredFresh = false;
  const handed = takeHandoff(url.search, url.hash, () => openPage({ hash }, 'new'));
  if (handed) await handed;
  else await openPage({ hash }, 'new');
  // 为拖出来的标签备着的窗口（waitingWindow），交来的没打开成（文件刚没了）：它已经在屏幕上了，照一个新窗口打开首页，不空着
  if (waitingWindow()) {
    stopWaiting();
    if (!navStore.get().current) ensureCurrent();
  }
  return true;
}

// 桌面版里 Chromium 自己走的窗口历史已经翻译成活动标签的一步（windowMoved），它的 popstate、hashchange 不再办
window.addEventListener('popstate', event => { if (!wasTranslated()) void followAddress(event.state, true); });
window.addEventListener('hashchange', () => { if (!wasTranslated()) void followAddress(history.state); });

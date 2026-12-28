import { trashLimitMB } from '../../../shared/preferences.mjs';
import type { CollectionCandidate, CollectionInfo, Column, ComponentSettings, DocLook, ExtensionMeta, FavoriteFile, FolderCoverage, FolderEntryDoc, FolderInfo, FolderLevel, FolderNamedDoc, LevelPages, Migration, MigrationCardState, MigrationFound, MigrationStatus, PageMeta, Report, TabFile, TrashEntry, UnifiedFacts, UnreadFolders } from './types';
import { language, t, told } from '../../../shared/i18n/index.mjs';
import { projectBase, projectItem } from '../../../shared/workspace-address.mjs';
import { fileOfEntry, isPreviewGrantId } from '../../../shared/project-id.mjs';
import { earlyOutline } from '../early/taken';

/**
 * 工作台接口：服务的 /__gallery/workspace/*（应用宿主：src/workbench/service.mjs，规格见 docs/workbench.md；带 ~<文件夹 id>/ 前缀的条目发给那个文件夹的运行时）。
 * GET 只校验 Host；POST 带着 info 里拿到的令牌，和保存一样校验 Host、Origin、令牌，
 * 与保存排在同一个队列里逐个执行。出错时抛出服务器给的说明，用界面的语言（told：带着模板和值的按模板说，否则整句查一遍）。
 */

interface Answer { ok: boolean; reason?: string; message?: string; text?: string; values?: unknown[] }

export type ExtensionChange = { title: string; baseTitle: string } | { move: { entry: string; ref: string; side: 'before' | 'after' }; baseOrder: string[] }
  | { remove: 'column' | { entry: string }; baseFile: string; baseRevision: string };
export const editExtension = (id: string, change: ExtensionChange) => post('extension-edit', { id, ...change });

const REASONS: Record<string, string> = {
  missing: t('找不到这份文档'), folder: t('找不到这个本地文件夹'), token: t('令牌失效'), origin: t('请求来源不对'), host: t('请求地址不对'), body: t('请求格式不对'),
};

async function answer<T>(response: Response): Promise<T & Answer> {
  const body = await response.json().catch(() => ({ ok: false, reason: 'server', message: t('服务器没有给出结果（HTTP {0}）', response.status) }));
  return body as T & Answer;
}

const offline = () => new Error(t('没有连上 Gallery 的本地服务：运行 gallery open 启动它。'));

async function get<T>(name: string, base = ''): Promise<T> {
  const query = new URL(name, 'http://gallery/');
  const owner = projectItem(query.searchParams.get('slug'));
  if (owner) { base = owner.base; query.searchParams.set('slug', owner.slug); name = query.pathname.slice(1) + query.search; }
  const response = await fetch(`${base}/__gallery/workspace/${name}`, { cache: 'no-store' }).catch(() => { throw offline(); });
  const body = await answer<T>(response);
  if (!body.ok) throw new Error(told(body) ?? REASONS[body.reason ?? ''] ?? t('读取失败（{0}）', body.reason));
  return body;
}

let cachedToken: string | null = null;

/** 请求带的令牌（info 里拿一次）；fresh：服务器换了令牌，重新拿 */
export async function editToken(fresh = false): Promise<string> {
  if (fresh) cachedToken = null;
  return cachedToken ??= (await get<{ token: string }>('info')).token;
}

export async function post<T>(name: string, payload: object, retry = true, scope: { base?: string; area?: string; signal?: AbortSignal } = {}): Promise<T> {
  const fields = payload as Record<string, unknown>;
  const field = ['slug', 'id', 'page'].find(key => projectItem(fields[key]));
  const owner = field ? projectItem(fields[field]) : null;
  const base = owner?.base ?? scope.base ?? '';
  const token = await editToken();
  const response = await fetch(`${base}/__gallery/${scope.area ?? 'workspace'}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token },
    body: JSON.stringify(owner && field ? { ...fields, [field]: owner.slug } : payload),
    signal: scope.signal,
  }).catch(() => { throw offline(); });
  const body = await answer<T>(response);
  // 服务器丢了状态、换了令牌：重新取一次
  if (!body.ok && body.reason === 'token' && retry) {
    cachedToken = null;
    return post(name, payload, false, scope);
  }
  // 带着服务器给的 reason（store.ts 的目录写回认 stale）和整个回答（迁移的「开始迁移」要它的 id）
  if (!body.ok) throw Object.assign(new Error(told(body) ?? REASONS[body.reason ?? ''] ?? t('操作没有成功（{0}）', body.reason)), { reason: body.reason, answer: body });
  if (owner) {
    const scoped = body as typeof body & { page?: PageMeta; report?: Report; entry?: TrashEntry };
    for (const item of [scoped.page, scoped.report, scoped.entry]) if (item?.slug && !projectItem(item.slug)) item.slug = '~' + owner.ws + '/' + item.slug;
    if (scoped.entry?.id && !projectItem(scoped.entry.id)) scoped.entry.id = '~' + owner.ws + '/' + scoped.entry.id;
  }
  return body;
}

/**
 * 侧栏的栏（文件夹、扩展、登记过的旧版工作区那一栏，outline.groups）、自定义页（侧栏里的顺序，首页在前），回收区（自定义页的），登记过的旧版工作区（迁移卡片认它们），
 * 扩展提供的栏和它们的条目，收藏，文件夹（on、list、loose，和 unified：我的文档是哪个文件夹这类事实）。每一样都可以没有（store.ts 读的时候补上空的）。
 * 工作台打开后第一次读，用页面一到就问了的那一份（early/start.ts）
 */
export const outline = () => earlyOutline(() => get<OutlineAnswer>('outline'));
type OutlineAnswer = Answer & { outline?: { version?: number; groups?: Column[] }; pages?: PageMeta[]; head?: string[]; trash?: TrashEntry[]; extensions?: ExtensionMeta[]; sandbox?: string; favorites?: string[]; folders?: { on: boolean; list: Record<string, FolderInfo>; loose?: Record<string, FolderInfo>; unified?: UnifiedFacts; previews?: PreviewGrant[]; recent?: RecentFiles; pageConflicts?: Record<string, string[]> | null }; iconTheme?: { id: string; stamp: string } };
/** 请服务先把条目 slug 的页面做好、留着，等读者打开它（state/ahead.ts）；不算打开。made：做好了；reason：为什么没做（busy：正在做另一份） */
export const makeAhead = (slug: string) => post<{ made: boolean; reason?: string }>('ahead', { slug }, false, { area: 'folder' });
/** 收藏的改动写进目录文件里的收藏（gallery favorite 和各个浏览器共用的那一份：shared/favorites.mjs）；失败不要紧，下次读到时再推一次 */
export const setFavorites = (change: { add?: string[]; remove?: string[] }) => post<{ favorites: string[] }>('favorite', change);
/**
 * 侧栏的栏写回服务器（顺序：拖动栏标题）；children 一律是空的（应用宿主的目录里没有条目）。base：改之前的（工作台读到或上一次写的）。服务器上的已经不是它
 * （别的标签页刚写过，工作台还没读到）时什么也不写，答 409 stale（store.ts updateMeta 重新读了再改一次）
 */
export const saveOutline = (tree: { children: Record<string, string[]>; groups: Column[] }, base: { children: Record<string, string[]>; groups: Column[] }) => post('outline', { outline: tree, base });
/** 搜索文档的正文：标题或正文里有这些字的报告，各带出现次数和前几处的片段（shared/search.mjs） */
export interface SearchHit { text: string; start: number; end: number; before: string; index: number }
/** doc：本地文件夹里的文档（docs/folders.md「Search」）带着它的条目信息和大标题，侧栏可能还没读到它那一层；还没有文件 id 的（「Files used」）slug 是它的路径，按路径打开 */
export interface SearchResult { slug: string; title: boolean; count: number; hits: SearchHit[]; doc?: (FolderEntryDoc | FolderNamedDoc) & { dir: string; title: string; folder: string } }
/**
 * pending：本地文件夹里还没读进搜索的文档有几篇（后台在读），这时过一会儿再问一次；scanning：有文件夹第一遍还没读完（C1），结果不完整；
 * partial：有文件夹没读全（①：没有权限、读不出来），那里的文档搜不到，不再问；
 * looking：有的文件夹很大，还在往下找，过一会儿再问一次；more：找到的比列出的多；
 * cloud、room、named：各有几个文件只按名字找过（只在云端，读它就要下载；一个文件夹的文字多到放不下；搜索要用的内容写不进磁盘）。
 * by：问的是哪个面板（它自己起的一个词）：它又问了别的字，上一个问题服务就不再找了
 */
export interface SearchAnswer { results: SearchResult[]; pending?: number; scanning?: boolean; partial?: boolean; looking?: boolean; more?: boolean; cloud?: number; room?: number; named?: number }
export const search = (q: string, by: string) => get<SearchAnswer>(`search?q=${encodeURIComponent(q)}&by=${by}`);
/**
 * 快速打开（A8，docs/folders.md「Quick open」）：文件夹里的文件按文件名和相对路径找，只读名字、不读文件、不等索引；doc：登记过的文件它那一行
 * （打开靠它），没有的带 format（它的名字说的格式，说不出的没有）、靠 folder 和 path 按路径打开；score：服务器的排序分。
 * all：开着「全部文件」的文件夹（state/tree.ts scopes）：它们磁盘上没登记的文件也找（有界的一次遍历）；没有字时只让它们先把遍历做好。
 * pending：有文件夹的登记表还没读好、第一遍还没读完、文件名的遍历还在走，或者有文件夹没及时回答，过一会儿再问一次；cut：遍历到了上限（每个文件夹 20 万个名字）停下，
 * 再往后的文件没有列出；more：找到的比列出的多；partial：有文件夹没读全（①，和 search 的一样）；roots：问到的每个文件夹走到了哪一步（0.5.2 文件树 2.1：
 * waiting 没及时回答、running 还在读、partial 停在缺口上、complete 读完了），面板据此说哪个文件夹还在读。
 * previews：别的文件夹里的图片、PDF、音频、视频也按名字找（只读名字，「文档」模式的快速打开也找得到它们：媒体查看 D2），结果行带 preview（它的种类）
 */
export interface NameResult { slug?: string; folder: string; path: string; name: string; score: number; format?: string; doc?: FolderEntryDoc & { dir: string }; preview?: string }
export interface NameRoot { id: string; name: string | null; state: 'waiting' | 'running' | 'partial' | 'complete'; coverage?: { reasons?: string[]; read?: number } }
export const names = async (q: string, all: readonly string[] = [], { previews = false }: { previews?: boolean } = {}): Promise<{ results: NameResult[]; pending: boolean; cut: boolean; partial: boolean; more: boolean; roots: NameRoot[] }> => {
  const { results, pending = false, cut = false, partial = false, more = false, roots = [] } = await get<{ results: NameResult[]; pending?: boolean; cut?: boolean; partial?: boolean; more?: boolean; roots?: NameRoot[] }>(`names?q=${encodeURIComponent(q)}${all.length ? `&all=${encodeURIComponent(all.join(','))}` : ''}${previews ? '&previews=1' : ''}`);
  return { results, pending, cut, partial, more, roots };
};
/** 复制本地路径（自定义页）：它的 page.html 在这台电脑上的完整路径（系统的写法） */
export const pagePath = async (slug: string) => (await get<{ path: string }>(`source?slug=${encodeURIComponent(slug)}&kind=page`)).path;

/** 设置 › 组件列表：工作区里的自定义块和内置块，各自的开关（src/server/component-settings.mjs） */
export const componentSettings = (pack?: string) => get<ComponentSettings>(pack === undefined ? 'components' : 'components?pack=' + encodeURIComponent(pack));
/** 拨一个开关：写进 gallery.json，答的是拨完之后的样子；net：允许这个块访问它 needs 里的网站（true），或撤回（false） */
export const switchComponent = (change: { id: string; hidden?: boolean; shown?: boolean; disabled?: boolean; unlisted?: boolean; net?: boolean }) => post<ComponentSettings>('components', change);
/** 拨一个块包的开关（gallery.json 的 components.packs），答的是拨完之后的样子 */
export const switchPack = (pack: string, enabled: boolean) => post<ComponentSettings>('components', { pack, enabled });
/** 导入一个块包：本机上文件夹或 zip 的路径（path），或选的 zip 文件的内容（zip，base64）；答的是装完之后的样子，installed 说装了什么 */
export const installPack = (from: { path: string } | { zip: string }) => post<ComponentSettings & { installed: { id: string; name: { zh: string; en: string }; version: string; did: 'installed' | 'updated' | 'same'; kept: string[] } }>('pack-install', from);
/** 设置 › 组件列表 › 文件图标（src/shared/icon-themes.mjs）：主题的列表（Gallery 原生在第一个）、正在用的那一套 */
export interface IconThemeSummary {
  id: string; label: string; builtin: boolean; version?: string | null; source?: string | null; imported?: string | null; icons?: number; preview?: string | null;
  extension?: { id: string; name: string; displayName: string; publisher: string; version: string | null } | null;
  uncovered?: { fonts?: number; masks?: number; missing?: number; script?: boolean };
}
export interface IconThemeList { themes: IconThemeSummary[]; current: string; stamp: string; missing?: string }
/** 一套主题画侧栏和标签页用的样子：图标定义对应的图片地址、基本的和浅色的关联（shared/icon-theme-match.mjs 按它挑） */
export interface IconThemeData { id: string; label: string; stamp: string; icons: Record<string, string>; dark: Record<string, unknown>; light: Record<string, unknown> | null }
export const iconThemes = () => get<IconThemeList>('icon-themes');
export const iconTheme = async (id: string) => (await get<{ theme: IconThemeData | null }>('icon-theme?id=' + encodeURIComponent(id))).theme;
/** 用哪一套（Gallery 原生：gallery），或移除导入的一套；答的是改完之后的列表 */
export const useIconTheme = (id: string) => post<IconThemeList>('icon-themes', { use: id });
export const removeIconTheme = (id: string) => post<IconThemeList>('icon-themes', { remove: id });
/** 导入 VS Code 的文件图标主题：本机上 .vsix、zip 或扩展文件夹的路径（path），或选的 .vsix 的内容（zip，base64，name 是文件名）；imported 说导入了什么 */
export const installIconTheme = (from: { path: string } | { zip: string; name: string }) => post<IconThemeList & { imported: { themes: { id: string; label: string; did: 'installed' | 'updated'; icons: number; uncovered: IconThemeSummary['uncovered'] }[]; skipped: { message: string; text?: string; values?: unknown[] }[] } }>('icon-theme-install', from);
/** 目录变了就叫一声（页面听的同一条事件流，连上时也说一次，docs/render.md「Settings」）；返回的函数关掉它 */
export function onCatalogChange(heard: (stamp: string) => void) {
  const events = new EventSource('/__gallery/events');
  events.onmessage = ({ data }) => {
    const [kind, stamp] = String(data).split(' ');
    if (kind === 'components' && stamp) heard(stamp);
  };
  return () => events.close();
}

/**
 * 工作区的文档列表变了就叫一声（同一条事件流，带 ?workspace 才听得到 workspace 消息：目录写过了——工作台自己、
 * 别的标签页或 gallery 命令写的——文档新建或没了、doc.json 的标题图标说明改了，src/server/routes.mjs）。
 * 断开后重新连上时也叫一声：断开期间可能错过了。返回的函数关掉它。
 *
 * 同一个地址的工作台标签页共用一条这样的连接（gallery open 每次都开一个标签页，gallery new 加 --open 也开）：HTTP/1.1 下浏览器对一个
 * 地址最多开 6 条连接，所有标签页一起算，每个标签页的页面已经占着一条（它自己的事件流），各开各的，三个标签页就占满了，
 * 之后的请求（保存、编辑器的模块、换页）都一直等着。拿到 Web Lock 的那个标签页开着它，听到的经 BroadcastChannel
 * 告诉别的标签页；它关掉了，锁交给下一个等着的标签页，那个连上时叫一声（交接之间可能错过了）。没有 Web Locks 的浏览器各开各的
 */
const WORKSPACE_EVENTS = 'gallery-workspace-events';
const workspaceListeners = new Set<() => void>();
const extensionListeners = new Set<(id: string | null) => void>();
const folderListeners = new Set<(id: string) => void>();
const entriesListeners = new Set<(message: string) => void>();
const updateListeners = new Set<(key: string) => void>();
const migrationListeners = new Set<() => void>();
const openedListeners = new Set<() => void>();
const settingsListeners = new Set<(id: string, set: Record<string, string>) => void>();
let stopWorkspaceEvents: (() => void) | null = null;

function followWorkspaceEvents() {
  const shared = typeof BroadcastChannel === 'function' && 'locks' in navigator ? new BroadcastChannel(WORKSPACE_EVENTS) : null;
  const deliver = (message: string) => {
    if (message === 'workspace') workspaceListeners.forEach(heard => heard());
    else if (message === 'extensions') extensionListeners.forEach(heard => heard(null));
    else if (message.startsWith('extensions ')) extensionListeners.forEach(heard => heard(message.slice('extensions '.length)));
    else if (message.startsWith('updated ')) updateListeners.forEach(heard => heard(message.slice('updated '.length)));
    else if (message.startsWith('folder ')) folderListeners.forEach(heard => heard(message.slice('folder '.length)));
    else if (message.startsWith('entries ')) entriesListeners.forEach(heard => heard(message.slice('entries '.length)));
    else if (message === 'migration') migrationListeners.forEach(heard => heard());
  };
  const tell = (message: string) => { deliver(message); shared?.postMessage(message); };
  // 开着事件流，听到的也告诉别的标签页；took：接手别的标签页的，连上时就叫一声
  const listen = (took: boolean) => {
    const events = new EventSource('/__gallery/events?workspace');
    let lost = took;
    events.onmessage = ({ data }) => {
      const message = String(data);
      if (message.startsWith('workspace ')) tell('workspace');
      else if (message.startsWith('window-settings ')) {
        const [, id, set] = message.split(' ');
        settingsListeners.forEach(heard => heard(id, JSON.parse(decodeURIComponent(set))));
      } else if (message.startsWith('extensions ') || message.startsWith('updated ') || message.startsWith('folder ') || message.startsWith('entries ') || message === 'migration') tell(message);
    };
    events.onerror = () => { lost = true; };
    events.onopen = () => { if (lost) { lost = false; tell('workspace'); tell('extensions'); tell('migration'); } else openedListeners.forEach(heard => heard()); };
    return () => events.close();
  };
  if (!shared) return listen(false);
  shared.onmessage = ({ data }) => { if (typeof data === 'string') deliver(data); };
  const quit = new AbortController();
  // 拿着锁、开着事件流，直到关掉
  const hold = (took: boolean) => new Promise<void>(release => {
    if (quit.signal.aborted) return release();
    const close = listen(took);
    quit.signal.addEventListener('abort', () => { close(); release(); }, { once: true });
  });
  let held = false;
  navigator.locks.request(WORKSPACE_EVENTS, { ifAvailable: true }, lock => { if (!lock) return; held = true; return hold(false); })
    .then(() => (held || quit.signal.aborted ? undefined : navigator.locks.request(WORKSPACE_EVENTS, { signal: quit.signal }, () => hold(true))))
    .catch(() => {}); // 还在等锁就关掉了（AbortError）
  return () => { quit.abort(); shared.close(); };
}

function stopIfUnused() {
  if (workspaceListeners.size || extensionListeners.size || updateListeners.size || folderListeners.size || entriesListeners.size || migrationListeners.size || settingsListeners.size) return;
  stopWorkspaceEvents?.();
  stopWorkspaceEvents = null;
}

export function onWorkspaceChange(heard: () => void) {
  workspaceListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { workspaceListeners.delete(heard); stopIfUnused(); };
}

/**
 * 别人写了的页面（同一条事件流的 updated <键>，src/server/updates.mjs）：Agent 或别的程序改了文件夹里的一篇文档或一个自定义页的 page.html，
 * 不是读者自己的修改。键是侧栏里的写法：文件夹里的文档是 ~<文件夹 id>/<文件 id>，自定义页是 @<slug>。断开期间的不补
 */
export function onPageUpdated(heard: (key: string) => void) {
  updateListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { updateListeners.delete(heard); stopIfUnused(); };
}

/**
 * 本地文件夹里的文件、文件夹变了（同一条事件流的 folder <id>，src/server/folder-runtime.mjs 告诉 src/server/routes.mjs）：侧栏重新读这一栏
 * 显示着的几层。断开期间的不补（连上时的 workspace 让侧栏整个重新读）
 */
export function onFolderChange(heard: (id: string) => void) {
  folderListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { folderListeners.delete(heard); stopIfUnused(); };
}

/** 事件流第一次连上了：在这以前说的都没听到（连着别的事件一起听，自己不开事件流） */
export function onEventsOpened(heard: () => void) {
  openedListeners.add(heard);
}

/**
 * 本地文件夹「全部文件」读过的几层里有变了的（同一条事件流的 entries <id>[ <层>…]，A4：src/server/app-routes.mjs entriesChanged；层是编码过的相对路径，
 * 根写作 .，没有层时是读过的每一层）：state/folders.ts 重新读那几层。断开期间的不补
 */
export function onEntriesChange(heard: (message: string) => void) {
  entriesListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { entriesListeners.delete(heard); stopIfUnused(); };
}

/**
 * 迁移的状态文件或迁移卡片自己的那份变了（同一条事件流的 migration：服务器盯着数据目录的 migrations/，src/server/projects.mjs）：迁移卡片重新读一次。
 * 断开后重新连上时也叫一声
 */
export function onMigrationChange(heard: () => void) {
  migrationListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { migrationListeners.delete(heard); stopIfUnused(); };
}

/**
 * gallery settings 请开着的窗口改只存在浏览器里的设置（同一条事件流的 window-settings <编号> <JSON>，src/server/window-settings.mjs）：开着事件流的那个标签页
 * 改并回答，不转告别的标签页（它们照 storage 事件跟上），所以一个浏览器只答一次
 */
export function onSettingsAsked(heard: (id: string, set: Record<string, string>) => void) {
  settingsListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { settingsListeners.delete(heard); stopIfUnused(); };
}

/** Extension IDs received on the shared workspace stream; null means reconnect and re-read all. */
export function onExtensionChange(heard: (id: string | null) => void) {
  extensionListeners.add(heard);
  stopWorkspaceEvents ??= followWorkspaceEvents();
  return () => { extensionListeners.delete(heard); stopIfUnused(); };
}

/** 写作偏好那一份（preference，不给就是第一份）的页面地址：直接编辑它的 .md（src/server/preferences-runtime.mjs） */
export const instructions = (preference?: string) => post<{ preference: string; url: string }>('instructions', { preference });
/** 侧栏里换图标：没打开的文件夹里的文档（按它的前缀发给它的文件夹的运行时）；icon 为 null 去掉 */
export const setIcon = async (slug: string, icon: string | null) => (await post<{ report: Report }>('icon', { slug, icon })).report;

/* ---------------- 文件夹里的文档：同一服务，路径前缀选它的文件夹的运行时 ---------------- */

/** 发给文件夹 ws（它的 fp- id）的运行时的命令（字体与布局、批注、导出、复制页面内容、复制为富文本……） */
export const draftCommand = <T>(ws: string, name: string, fields: object = {}) => post<T>(name, fields, true, { base: projectBase(ws), area: ['markdown', 'import', 'rich'].includes(name) ? 'transfer' : name === 'annotations' ? 'edit' : 'workspace' });
/** 字体与布局：只写明确选择的那一项（读者自己的那层），report.look 是生效后的样子；设为全局默认：当前文档的样子写进用户级的全局默认，各文档自己的不变 */
export const setLookDraft = async (ws: string, slug: string, field: keyof DocLook, value: string) => (await draftCommand<{ report: Report }>(ws, 'look', { slug, field, value })).report;
export const setGlobalLookDraft = (ws: string, slug: string) => draftCommand<{ look: DocLook }>(ws, 'looks', { slug });
/** 批注删除的撤销：放回它的 annotations.json */
export const restoreAnnotationsDraft = (ws: string, slug: string, items: unknown[]) => draftCommand(ws, 'annotations', { slug, restore: items });
/** 在文件夹中显示：一个自定义页（page）、写作偏好（preference）、文件夹里的一处（folder、path），或还没添加的文件夹的预览说读不了的一个（preview 是预览答的 root，加 path）；inside（打开本地文件夹，只给 folder 的）：打开到这个文件夹里面，不是在上一层选中它；opened 为 false 时 message 用读者的话说原因（why 是内部代码，不给读者看） */
export const reveal = (target: { page?: string; preference?: string; folder?: string; preview?: string; path?: string; inside?: true }) => post<RevealAnswer>('reveal', target);
/** 在文件夹中显示的回答：ok 是请求收到了、目标在；opened 是文件管理器的程序启动了（有没有选中它，没有哪个进程会说）；没启动时 why 是内部的代码，message、text、values 是读者的话（said） */
export type RevealAnswer = { path: string; opened: boolean; why?: string; message?: string; text?: string; values?: unknown[] };
/** 在文件夹中显示没打开时提示的那一句：服务器用读者的话说的原因（told），从不露出 why 里的内部代码（0.5.1 的侧栏直接显示过 GALLERY_NO_BROWSER is set） */
export const notRevealed = (answer: RevealAnswer) => { const why = told(answer); return why ? t('没有打开文件夹：{0}', why) : t('没有打开文件夹'); };

/** 在外部编辑器中打开：本地文件夹里的一个文件（folder 是它的 id，path 是相对路径）；opened 为 false 时 why 说原因，message、text、values 是服务器用中文说的话（told） */
export const openExternalEditor = (target: { folder: string; path: string }) => post<{ path: string; opened: boolean; why?: string; message?: string; text?: string; values?: unknown[] }>('external-editor', target);

/** 网页让不让别的页面嵌入（服务器去问，记一小时；扩展提供的有网址的条目打开前问，LinkView.tsx）：reason own 是 Gallery 自己的地址 */
export const frameable = (url: string) => post<{ frameable: boolean; reason?: string }>('frameable', { url });

/* ---------------- 自定义页 ---------------- */

/** 自定义页改标题：只改它的 page.json（page.html 是 Agent 写的） */
export const renamePage = async (slug: string, title: string) => (await post<{ page: PageMeta }>('rename', { slug, title, kind: 'page' })).page;
/** 自定义页换图标（侧栏头部那一行的图标）：只写它的 page.json；icon 为 null 去掉 */
export const setPageIcon = async (slug: string, icon: string | null) => (await post<{ page: PageMeta }>('icon', { slug, icon, kind: 'page' })).page;
/** 自定义页移到回收区（首页也一样）：整个文件夹，它在侧栏头部的位置留着，恢复时回到原处 */
export const trashPage = (slug: string) => post<{ entry: TrashEntry } | { where: 'system'; undo: string | null }>('trash', { slug, kind: 'page', limitMB: trashLimitMB() });
/** 侧栏头部各行的新顺序（拖动之后）：写进工作区的目录文件，每个浏览器都按它排 */
export const setHead = async (order: string[]) => (await post<{ head: string[] }>('head', { order })).head;
/** 新建页面：一个空白的自定义页（中间说让 Agent 来写），标题先是给的（未命名页面），放在 after 那一页的下面，不给时放最后 */
export const newPage = async (title: string, after: string | null) => (await post<{ page: PageMeta }>('new-page', { title, after, language })).page;
/** 一张放回的卡片、一个没放回的默认块（页面服务 restore-defaults 的回答：docs/render.md「A custom page」） */
export interface RestoredCard { card: string; block: string; name?: { zh: string; en: string } | null }
export interface SkippedBlock { block: string; reason: string; name?: { zh: string; en: string } | null }
export interface Restored { added: RestoredCard[]; skipped: SkippedBlock[] }
/**
 * 「恢复默认卡片」由工作台自己发（那一页没连上时；连上时由页面做，见 commands.ts restoreDefaultCards）：
 * 页面服务的 restore-defaults，和保存一样带令牌、排队
 */
export async function restoreDefaults(slug: string, retry = true): Promise<Restored> {
  const owner = projectItem(slug), base = owner?.base ?? '';
  const token = await editToken();
  const response = await fetch(`${base}/__gallery/pages/${encodeURIComponent(owner?.slug ?? slug)}/cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token },
    body: JSON.stringify({ op: 'restore-defaults' }),
  }).catch(() => { throw offline(); });
  const body = await answer<Restored>(response);
  if (!body.ok && body.reason === 'token' && retry) {
    cachedToken = null;
    return restoreDefaults(slug, false);
  }
  if (!body.ok) throw new Error(told(body) ?? REASONS[body.reason ?? ''] ?? t('操作没有成功（{0}）', body.reason));
  return body;
}
/** 恢复回收区里的一个自定义页：答 page */
export const restore = (id: string) => post<{ page?: PageMeta; entry: TrashEntry }>('restore', { id });
/** away：文件夹已不在侧栏的那一项（回收区 TrashEntry.away），交给应用宿主（它的文件夹没有运行时） */
export const destroy = (id: string, away = false) => post('destroy', away ? { entry: id } : { id });

export interface PreferenceDocument { id: string; name: string; file: string; enabled: boolean; revision: string }
export type PreferencePreview = Pick<PreferenceDocument, 'id' | 'name' | 'enabled'> & { preview: string };
export const preferencePreviews = () => post<{ items: PreferencePreview[] }>('preference-previews', {});
export const preferenceDocuments = () => get<{ items: PreferenceDocument[]; hint?: boolean }>('preferences');
/** 入门引导（features/welcome/）：这台电脑上打开工作台时要不要出（show：还没看过这一版的引导；沙盒里、GALLERY_NO_WELCOME 时不出）和引导的版本 */
export const welcomeFacts = () => get<{ show: boolean; version: number }>('welcome');
/** 入门引导关上了（怎么关的都算）：这一版记成看过了，记在数据文件夹的 hints.json（shared/welcome.mjs），网页版和桌面版共用一份 */
export const markWelcome = (version?: number) => post<{ version: number }>('welcome', version ? { version } : {});
export const changePreferences = (change: object) => post<{ items: PreferenceDocument[]; selected: string; hint?: boolean }>('preference-edit', change);

/* ---------------- 本地文件夹（docs/folders.md，src/server/folder-runtime.mjs） ---------------- */

/** 添加文件夹… 的预览：路径指的文件夹里有几篇 Markdown、分在几个文件夹、按 .gitignore 跳过几个、像不像 Obsidian 库；已经添加过的答 existing */
/** workspaces：下面有几个旧版 Gallery 工作区（整个跳过，没有计入；卡片说可以迁移）；coverage：没数到的文件夹（①：没有权限、读不出来，卡片在计数下面说），unread：它们各是哪些；media：图片、PDF、音频、视频各有几个（0.5.5；附件文件夹里的不算，一个也没有时没有这一项）；一篇文档也没有时 folders 是它们分在几个文件夹里 */
export interface FolderPreview { root: string; existing?: boolean; counted?: boolean; documents?: number; html?: number; data?: number; text?: number; legacy?: number; media?: { image?: number; pdf?: number; audio?: number; video?: number }; folders?: number; gitignored?: number; obsidian?: boolean; cut?: boolean; coverage?: FolderCoverage; unread?: UnreadFolders; workspaces?: number }
export const folderPreview = (path: string, signal?: AbortSignal) => post<FolderPreview>('folder-preview', { path }, true, { signal });
/** 登记这个文件夹，它的栏放在 after 那一栏的下一个位置；已经添加过的答 existing（只定位过去） */
/** 单独打开的文件（2b）从侧边栏移除：它的登记去掉，Gallery 存的东西放到一边（文件本身不动） */
export const forgetLoose = (id: string) => post<{ ok: true }>('loose-forget', { id });
export const addFolder = (path: string, after: string | null) => post<{ id: string; column: string; root: string; existing: boolean }>('folder-add', { path, after });
/** 打开添加卡片时只准备 Windows 选择器。旧版服务不识别这条命令，点按钮时仍能直接选择。 */
export const prepareFolderPick = () => post('folder-pick-prepare', {}).catch(() => {});
/** 「选择文件夹」（阶段 3c）：服务器在这台电脑上打开系统的选文件夹对话框；start 是它先打开的位置，title 是对话框的标题。选了答 path，关掉、没有对话框、已经开着一个答 reason */
export const folderPick = (start: string, title: string) => post<{ path?: string; reason?: 'cancel' | 'none' | 'busy' | 'failed' }>('folder-pick', { start, title });

async function folderGet<T>(id: string, route: string): Promise<T> {
  const response = await fetch(`${projectBase(id)}/__gallery/folder/${route}`, { cache: 'no-store' }).catch(() => { throw offline(); });
  const body = await answer<T>(response);
  if (!body.ok) throw Object.assign(new Error(told(body) ?? t('读取失败（{0}）', body.reason)), { reason: body.reason });
  return body;
}
/** 没读到的文件夹是哪些（0.5.5，docs/folders.md「What a read did not reach」）：没有权限的、读不出来的，各最多 200 个 */
export const folderGaps = (id: string) => folderGet<{ unread: UnreadFolders }>(id, 'gaps');
/** 本地文件夹的一层：dir 是它在文件夹里的相对路径（/ 分隔，根是空字符串） */
export const folderTree = (id: string, dir: string) => folderGet<FolderLevel & { dir: string }>(id, `tree?dir=${encodeURIComponent(dir)}`);
/**
 * 「全部文件」的一层（A4，docs/folders.md「All files」）：磁盘上真实的文件夹和文件，文件夹在前，各按名字排；登记过的文件带它那一行（doc，和「文档」
 * 那一层的一样，侧栏不列的带 unlisted），旧版 Gallery 文档的文件夹是它那一篇；listed：「文档」里也列的文件夹（行菜单照旧）；dim：版本库、依赖、构建的文件夹
 * （灰着，点开读一层，不跟着变）；cut：超过 5000 条没列出的条数；more：这一层的名字太多（超过 50000 个）没读完，cut 是至少几条（①）
 */
export interface EntryFolder { name: string; path: string; dim?: string; listed?: boolean; icon?: string }
export interface EntryFile { name: string; path: string; link?: boolean; format?: string; doc?: FolderEntryDoc | FolderNamedDoc }
export interface EntriesLevel { dir: string; dim?: string; cut: number; more?: boolean; folders: EntryFolder[]; files: EntryFile[]; pages?: LevelPages }
export const folderEntries = (id: string, dir: string) => folderGet<EntriesLevel>(id, `entries?dir=${encodeURIComponent(dir)}`);
/**
 * 一层的一页（0.5.2 文件树 ⑤，GET folder/level，docs/folders.md「A level by pages」）：view 是「文档」（documents）或「全部文件」（all），
 * 从第 start 行起 limit 行，和侧栏画的顺序一样（文件夹在前）；version：这一层上次读到的版本（不是它了答现在的这一页、stale）；keys：只要选择用的那几样
 * （key、种类、名字、路径、格式、子页面文件夹、灰着的原因、链接）。答这一层的版本、一共几行、这几行，和这一层的事实（「文档」的 pending、unsettled、coverage、
 * subpages、根的 extras，「全部文件」的 dim、cut、more）。一行是 { key, kind, name, path, … }：「文档」的文件夹那一行（count、icon、partial）或文档那一行
 * （和 folder/tree 的一样，带 kids），「全部文件」的文件夹、文件（登记过的带 doc）
 */
export interface LevelRow { key: string; kind: 'dir' | 'doc' | 'file'; name: string; path: string; [field: string]: unknown }
export interface LevelPage { dir: string; view: 'documents' | 'all'; version: string; total: number; start: number; rows: LevelRow[]; stale?: boolean; pending?: boolean; unsettled?: boolean; coverage?: FolderCoverage | null; subpages?: false; extras?: FolderLevel['extras']; dim?: string; cut?: number; more?: boolean }
export const folderLevel = (id: string, ask: { view: 'documents' | 'all'; dir: string; start: number; limit: number; version?: string; keys?: boolean }) =>
  folderGet<LevelPage>(id, `level?view=${ask.view}&dir=${encodeURIComponent(ask.dir)}&start=${ask.start}&limit=${ask.limit}${ask.version ? `&version=${encodeURIComponent(ask.version)}` : ''}${ask.keys ? '&fields=keys' : ''}`);
/**
 * 这个窗口（window：自己起的一个名字）里有没有人在用这几层（POST folder/settle，0.5.4；state/levelRest.ts 报）：rest 是没人在用，open 是这一层里展开着的文件夹。
 * 每个窗口都没人在用时，服务器把这一层里空的文件夹一次撤掉
 */
export const folderSettle = (id: string, window: string, levels: { dir: string; rest: boolean; open: string[] }[]) => post<object>('settle', { window, levels }, true, folderScope(id));
/** keys 里第一个还在这一层的，在第几行（GET folder/level 的 find，最多 64 个，地址太长时后面的不问）：都不在这一层时 null */
export const folderLevelFind = (id: string, view: 'documents' | 'all', dir: string, keys: string[]) => {
  let asked = '';
  for (const key of keys.slice(0, 64)) {
    const one = `&find=${encodeURIComponent(key)}`;
    if (asked && asked.length + one.length > 6000) break;
    asked += one;
  }
  return folderGet<Omit<LevelPage, 'start' | 'rows'> & { index: number; key: string }>(id, `level?view=${view}&dir=${encodeURIComponent(dir)}${asked}`)
    .catch((error: Error & { reason?: string }) => { if (error.reason === 'key') return null; throw error; });
};
/**
 * key 那一行在侧栏里的位置（GET folder/where，定位用）：从第一层往下每一层（dir）的版本、一共几行、它那一行（文件夹，或子页面文件夹画成的那一页）在第几行，
 * 最后一层是它自己。侧栏不列的（missing、unlisted）答 null
 */
export interface FolderWhere { view: 'documents' | 'all'; key: string; path: string; levels: { dir: string; version: string; total: number; index: number; key: string }[] }
export const folderWhere = (id: string, view: 'documents' | 'all', key: string) =>
  folderGet<FolderWhere>(id, `where?view=${view}&key=${encodeURIComponent(key)}`)
    .catch((error: Error & { reason?: string }) => { if (error.reason === 'missing' || error.reason === 'unlisted') return null; throw error; });
/** 文件夹 dir 里侧栏画出来的第一篇（GET folder/first，「第一篇」）：先这一层，没有就一层层往下（深度优先）；skip 里的路径（正在移到回收站的）和它们里面的不算。没有时 null */
export const folderFirst = (id: string, dir: string, skip: string[] = []) =>
  folderGet<{ dir?: string; doc: (FolderEntryDoc & { kids?: unknown }) | null }>(id, `first?dir=${encodeURIComponent(dir)}${skip.map(path => `&skip=${encodeURIComponent(path)}`).join('')}`);
/** 「全部文件」里一个条目的信息（信息页 FileInfo.tsx、文件视图 features/preview/useFileFacts.ts）：大小、修改时间、种类；to：链接指向哪里；doc：已经登记的那一篇；preview：预览类文件的那几样（下面）；office：旧版 Excel 文件（名字说的，从不当文本读：xls 是 .xls、.xlt，xlsb 是 .xlsb） */
export interface EntryFacts { name: string; path: string; kind: 'file' | 'dir' | 'link' | 'other'; size: number; mtime: number; format?: string; text?: boolean; to?: string; doc?: FolderEntryDoc & { dir: string }; preview?: PreviewFacts; office?: 'xls' | 'xlsb' }
/**
 * 预览类文件（图片、PDF、音频、视频，docs/folders.md「Previews」）的 facts：kind 是它那一行的 id，type 是发它的媒体类型，stamp 是它这一版的戳（entry-file 的 ETag，
 * 带在地址的 v= 上钉住这一版），looks：开头的字节像不像这一种（不像的是读不出来）；图片从文件头读的 width、height、format、animated（不止一帧的 PNG、WebP；不解码）；
 * large：超过上限（bytes、pixels）；writes：转过、裁过的这张图能写到哪（src/server/picture-write.mjs mayOf：save 写回原文件和另存为副本，copy 只能另存，没有是都不能）
 */
export interface PreviewFacts { kind: string; type: string; stamp: string; looks: boolean; width?: number; height?: number; format?: string; animated?: boolean; large?: 'bytes' | 'pixels'; writes?: 'save' | 'copy' }
export const folderEntry = (id: string, rel: string) => (isPreviewGrantId(id) ? grantGet<EntryFacts>(id, 'facts') : folderGet<EntryFacts>(id, `entry?path=${encodeURIComponent(rel)}`));
/**
 * 文件夹里一篇 Gallery 文档或 Markdown 的字数（GET workspace/query 的 document：自定义页的卡片读的那一份，shared/words.mjs countWords 数的，
 * 中文一个字一个、别的连着的字母数字一个）：服务器按文件的大小和修改时间记着，没变就不重读（src/server/folder-runtime.mjs documentFacts）；
 * 读不了的（超过读取上限、云盘的占位文件）是 null。「···」底部的元信息用（topbar/DocFacts.tsx）
 */
export async function documentWords(id: string, fileId: string): Promise<number | null> {
  const options = encodeURIComponent(JSON.stringify({ slug: fileId }));
  const response = await fetch(`${projectBase(id)}/__gallery/workspace/query?kind=document&options=${options}`, { cache: 'no-store' }).catch(() => { throw offline(); });
  const body = await answer<{ data?: { words?: unknown } }>(response);
  return body.ok && typeof body.data?.words === 'number' ? body.data.words : null;
}
/**
 * 引用了一篇文档或一个文件的那些文档（GET folder/backlinks，0.5.2 双链，docs/folders.md「Links, peeks and backlinks」）：顶栏的「N 个引用」问
 * （features/backlinks/BacklinksButton.tsx）。slug 是文件夹里一篇有记录的（文件 id，或 ~<文件夹>/<文件 id> 的条目），rel 是没有记录的文件
 * （图片、PDF 这些：相对文件夹根的路径）。答：count 是不同的来源有几篇（不算自己），items 是其中最多 50 篇（slug 是来源的文件 id，folder 是它的文件夹，
 * 别的文件夹的也在里面；name 是文件名，dir 是它所在的文件夹，根是空的），more 是没列出的（篇数，或只说有没有），pending：还在建、count 是已经读到的，
 * partial：有一部分没读到（别的文件夹没答、太大的文件）。问不到（还没有这条路由、出错）抛错
 */
export interface Backlink { slug: string; folder: string; name: string; dir: string; format?: string; mtime?: number; path?: string }
export interface BacklinksAnswer extends NotWhole { count: number; items: Backlink[]; more?: number | boolean; pending?: boolean }
/**
 * 数的时候没看全（docs/folders.md「Not whole, said」）：partial 有没读到的；reading 是文件夹还在读，过一会儿就全了。说法在 askLinks.ts notWholeSaid
；
 * unread：要改的这一项里没能读到的文件夹（前三个的相对路径），unreadCount 一共几个（「A folder never read」）
 */
export interface NotWhole { partial?: boolean; reading?: boolean; unread?: string[]; unreadCount?: number }
export const backlinks = (id: string, of: { slug: string } | { rel: string }) =>
  folderGet<BacklinksAnswer>(id, `backlinks?${'rel' in of ? `path=${encodeURIComponent(of.rel)}` : `doc=${encodeURIComponent(fileOfEntry(of.slug) ?? of.slug)}`}`);
/** 文件视图里一个预览类文件的字节（GET folder/entry-file）：v= 是 facts 的戳，钉住那一版（文件换了答 412，视图再问一次 facts） */
export const folderEntryFile = (id: string, rel: string, stamp: string) => (isPreviewGrantId(id) ? `/__gallery/preview/${id}/file?v=${encodeURIComponent(stamp)}`
  : `${projectBase(id)}/__gallery/folder/entry-file?path=${encodeURIComponent(rel)}&v=${encodeURIComponent(stamp)}`);
/**
 * 转过、裁过的图写进文件（POST folder/picture，src/server/picture-write.mjs；docs/folders.md「A picture turned or cropped」）：save 写回原文件（stamp 是看着的那一版，
 * 外面改过就不写，reason 是 changed；答 undo，撤销用它），copy 在旁边另存一份（答它的 path、name），undo 把保存以前的字节放回去。upload 是先传上去的新图
 */
export const writePicture = <T extends object = { stamp: string | null }>(id: string, body: { how: 'save'; path: string; stamp: string; upload: string } | { how: 'copy'; path: string; upload: string } | { how: 'undo'; path: string; undo: string }) =>
  post<T>('picture', body, true, { base: projectBase(id), area: 'folder' });
/** PDF 阅读器那一页现在的地址（GET workspace/pdf-reader）：在沙盒的源上，带它这一版的戳；null 是沙盒没起来 */
export const pdfReader = async () => (await get<{ frame: string | null }>('pdf-reader')).frame;
/**
 * 单独查看的一个文件（预览授权，媒体查看 P7，docs/folders.md「A file looked at by itself」：不在已添加文件夹里的图片、PDF、音视频，只这一个文件）：
 * 侧栏「单独打开的文件」里列的（outline 的 folders.previews）：id 是 pv- 加 26 个字符，name 是它的名字，file 是它的完整路径，root 是它所在的文件夹，there：那里现在有没有文件
 */
export interface PreviewGrant { id: string; name: string; file: string; root: string; there: boolean }
/** 侧栏「临时文件」（outline 的 folders.recent，src/shared/recent-files.mjs recentFacts）：最近打开的在前的键、上限、整栏藏没藏 */
export interface RecentFiles { limit: number; hidden: boolean; ids: string[] }
/** 设「临时文件」：limit（1 到 50，调小时留最近打开的）、hidden（隐藏或显示整栏）；都不忘掉文件的登记、历史和批注 */
export const setRecentFiles = (change: { limit?: number; hidden?: boolean }) => post<{ limit: number; hidden: boolean }>('recent-files', change);
async function grantGet<T>(id: string, what: string): Promise<T> {
  const response = await fetch(`/__gallery/preview/${id}/${what}`, { cache: 'no-store' }).catch(() => { throw offline(); });
  const body = await answer<T>(response);
  if (!body.ok) throw Object.assign(new Error(told(body) ?? t('读取失败（{0}）', body.reason)), { reason: body.reason === 'grant' ? 'missing' : body.reason });
  return body;
}
/** 预览授权的「用默认程序打开」「在文件夹中显示」：opened 为 false 时 message 用读者的话说原因（why 是内部代码） */
export const grantAction = (id: string, what: 'open-system' | 'reveal') => post<RevealAnswer>(what, {}, true, { area: `preview/${id}` });
/** 从侧栏移除一个单独查看的文件（只是不再列它，文件不动） */
export const forgetGrant = (id: string) => post<{ ok: true }>('preview-forget', { id });
/** 按路径单独查看一个文件（POST workspace/preview-open）：在已添加的文件夹里的答 folder、relative；不在的答 id（新的或原来的那个授权） */
export const openPreviewPath = (file: string) => post<{ id?: string; file?: string; name?: string; kind: string; folder?: string; relative?: string }>('preview-open', { path: file });
/**
 * 按路径打开文件夹里的一个文件（A3 的 POST folder/locate）：登记它、答它那一篇；不认识又不是文本的答 415 unknown、链接答 409 link 或 404 passed
 * （出错时 reason 跟着 Error）
 */
export const folderLocate = async (id: string, rel: string) => (await post<{ doc: FolderEntryDoc & { dir: string } }>('locate', { path: rel }, true, { base: projectBase(id), area: 'folder' })).doc;
/** 本地文件夹里的一篇文档（按它的 doc- id）：地址栏里打开它时用，侧栏还没读到它那一层 */
export const folderDoc = async (id: string, doc: string) => (await folderGet<{ doc: FolderEntryDoc & { dir: string } }>(id, `doc?id=${encodeURIComponent(doc)}`)).doc;
/**
 * 本地文件夹里新建一篇空的 未命名.md（英文系统 Untitled.md，重名加 2、3）：dir 是它所在的文件夹（根是空字符串）；答这篇文档（docs/folders.md「New documents」）。
 * place（tree-place）：它那一行排在哪：{ after: 文件 id } 紧排在那一篇下面，{} 排在那个文件夹的最后（服务器写进那一层的顺序）；不给时照旧按名字排。
 * under（子页面，docs/folders.md「Subpages」）：建在这一篇（它的 doc- id）同名的文件夹里，文件夹没有就先建，排在那个文件夹的最后；dir 不看
 */
export const folderNew = async (id: string, dir: string, format?: string, place?: { after?: string }, under?: string) => (await post<{ doc: FolderEntryDoc & { dir: string } }>('new', { dir, ...(under ? { under } : {}), ...(format ? { format } : {}), ...(place ? { place } : {}) }, true, { base: projectBase(id), area: 'folder' })).doc;

/* ---------------- 本地文件夹的文件操作（阶段 P4b，docs/folders.md「Files and folders」「The settings」） ---------------- */

const folderScope = (id: string) => ({ base: projectBase(id), area: 'folder' });
/**
 * 改名的回答：ask（别的文档有链接指向它，还没说怎么办：什么都没改），或改好了（renamed），一并更新了几篇（updated）、哪几篇没更新成（missed）。
 * Obsidian 库里属性（front matter）的链接有 Gallery 不改的（带锚点、类型标签，改了 YAML 会读成别的值）：问的时候 props 是这样的文档有几篇、
 * propsOnly 是其中除了这些再没有要改的几篇；改好以后 propsLeft 是这样的文档的名字（askLinks.ts）。
 * 子页面（docs/folders.md「Subpages」）：页面和它同名的文件夹一起改名，folder 是那个文件夹从哪儿改到哪儿（侧栏展开着的跟着换）；文件夹里还有别的文件时
 * 先答 ask 'mixed'（FolderMixed：什么都没改），读者选了以后带 folder 'with' | 'without' 再问
 */
export interface FolderRenamed extends PropsLinks, NotWhole { ask?: boolean | 'mixed'; others?: number; cut?: boolean; count?: number; names?: string[]; pages?: number; renamed?: boolean; doc?: FolderEntryDoc & { dir: string }; dir?: string; updated?: number; missed?: string[]; folder?: string | SubfolderMoved }
/** 子页面的文件夹改到了哪儿（相对路径） */
export interface SubfolderMoved { from: string; to: string }
/** 页面同名的文件夹里还有别的文件（不是侧栏列出的文档、图片、assets/ 里的、系统的小文件）：folder 是文件夹的名字，others 有几个，names 前几个的名字，cut 是数到上限还没数完 */
export interface FolderMixed { ask: 'mixed'; folder: string; others: number; names: string[]; cut?: boolean }
/** 改名：一篇文档（doc：它的 doc- id）或一个文件夹（dir：相对路径）；links 不给时先问（ask），update 一并更新链接，keep 只改名；folder 是混着放时的回答 */
export const folderRename = (id: string, target: { doc?: string; dir?: string }, name: string, links?: 'update' | 'keep', folder?: 'with' | 'without') =>
  post<FolderRenamed>('rename', { ...(target.doc ? { slug: target.doc } : { dir: target.dir }), name, ...(links ? { links } : {}), ...(folder ? { folder } : {}) }, true, folderScope(id));
/** 属性里留着没改的链接（ob-relink；说法见 FolderRenamed） */
export interface PropsLinks { props?: number; propsOnly?: number; propsLeft?: string[] }
/**
 * 导入到本地文件夹（5a-E，docs/folders.md「Importing」）：上传好的文件（uploads：transfer.ts uploadFile 的编号）在 dir 里各成为一篇
 * Gallery 文档（单个 .html，图片在它旁边的 assets/，重名加 2、3）；docs：做成的顶层文档（ZIP 里的子页面放在和上一级同名的文件夹里，不算在内）
 */
/** missing：没带进来的图片（页面写的地址）；away：其中在文件夹外面、没读的（往上出了文件夹的、写成完整路径的） */
export interface FolderImported { docs: (FolderEntryDoc & { dir: string })[]; pages: number; skipped: string[]; missing?: string[]; away?: string[]; inert?: number }
/** under：一页的文件 id，导入成它的子页面（进它的同名文件夹，没有时先建：答的 madeDir） */
export const folderImport = (id: string, dir: string, uploads: string[], from: string, language: string, under?: string) => post<FolderImported>('import', { dir, uploads, from, language, ...(under ? { under } : {}) }, true, folderScope(id));
/**
 * 按磁盘上的路径导入一个 Markdown 或 HTML 文件（桌面版的「导入」：外壳给出拖进来、选的文件的真实路径，galleryDesktop.pathForFile）：
 * 服务器自己读它，它在所在文件夹和子文件夹里按相对路径写的图片一起带上（src/transfer/disk-pictures.mjs，不出那个文件夹）；
 * given：和它一起拖进来、选的图片（上传的编号），文件夹里给不出的按名字从这些里找
 */
export const folderImportPath = (id: string, dir: string, file: string, from: string, language: string, under?: string, given: string[] = []) => post<FolderImported>('import', { dir, path: file, from, language, ...(under ? { under } : {}), ...(given.length ? { given } : {}) }, true, folderScope(id));
/**
 * 创建副本（5a，src/server/document-lifecycle.mjs duplicate）：文件夹里一篇 Gallery 文档或 Markdown 在它旁边复制一份（名字加「副本」，重名再加 2、3；
 * Gallery 文档换一个新的 Native ID，assets/ 共用），答这份副本
 */
export const folderDuplicate = async (id: string, slug: string) => (await post<{ doc: FolderEntryDoc & { dir: string } }>('duplicate', { slug }, true, folderScope(id))).doc;
/**
 * 转换为 ›（MF-18a，src/server/document-lifecycle.mjs convert；docs/folders.md「Converting」）：文件夹里一篇文档原地转成 to 格式
 * （新文件放在旁边、扩展名换掉，重名加 2、3；原文件进系统回收站）。会丢东西时什么都不做，答 ask lossy、会丢的东西（losses，服务器说的话）
 * 和问的时候文件的版本；读者同意后带 confirm（那个版本）再问一次才转，这期间文件变了就再问。转好了答新文件（doc）、原文件的 id（from）和撤销用的 undo。
 * Excel 工作簿转成 CSV：工作簿留在原处（kept），答转换出的 CSV（docs，一个工作表一个）和 uncalculated（没有结果的公式，在 CSV 里空着的格数）；
 * 有几个工作表时先答 ask 'sheets'（sheets：index 是它在工作簿里的次序，hidden 是在 Excel 里隐藏着的），读者选好以后带 sheets 再问一次
 */
export interface BookSheet { index: number; name: string; hidden: boolean }
export type FolderConverted =
  | { ask: 'sheets'; sheets: BookSheet[]; active: number }
  | { ask?: undefined; kept: true; docs: (FolderEntryDoc & { dir: string })[]; from: string; undo: string; uncalculated: number }
  | { ask: 'lossy'; losses: { message: string; text?: string; values?: unknown[] }[]; version: string }
  | ({ ask: true; count: number; names: string[]; pages?: number } & PropsLinks)
  | FolderMixed
  | ({ ask?: undefined; kept?: undefined; doc: FolderEntryDoc & { dir: string }; from: string; undo: string | null; lost?: boolean; lossless: boolean; updated?: number; missed?: string[]; versions?: number; folder?: SubfolderMoved } & PropsLinks);
/**
 * name：改名时一起转换（docs/folders.md「A rename that converts」），转换出的文件的整个名字；不给就是原来的名字换上新格式的扩展名。
 * 改名时别的文档有链接指向它：服务器先答 ask: true（count、names、pages，和改名的一样），links 是读者的回答（'update' 一并更新 / 'keep' 只改名）；
 * 转好以后 updated、missed 是链接更新了几篇、哪些没更新成，propsLeft 是 Obsidian 库里属性的链接留着没改的几篇（和改名的一样，PropsLinks），versions 是原文件有几个历史版本（留在原文件上）。
 * 改名带着子页面的文件夹时和改名一样：混着放先答 ask 'mixed'，folder 是读者的回答；转好以后 folder 是文件夹从哪儿改到哪儿
 */
export const folderConvert = (id: string, slug: string, to: string, confirm?: string, name?: string, links?: 'update' | 'keep', folder?: 'with' | 'without', sheets?: number[]) => post<FolderConverted>('convert', { slug, to, ...(sheets ? { sheets } : {}), ...(confirm ? { confirm } : {}), ...(name ? { name } : {}), ...(links ? { links } : {}), ...(folder ? { folder } : {}) }, true, folderScope(id));
/**
 * 撤销一次转换：原文件从系统回收站放回原处（id、历史、批注跟着回来），转换出的文件删掉；转换出的文件之后改过、或不在了时不撤销，抛出原因。
 * 改名转换带着子页面的文件夹时：改回去了 folder 是文件夹从哪儿改回到哪儿；没能改回去（原来的名字这期间被占了）folderLeft 是它现在在哪。
 * 工作簿转成的 CSV（kept）：只删转换出的 CSV（gone 是删掉的 id），改过的留着（left 是它们的名字）
 */
export type FolderUnconverted = {
  kept?: undefined; doc: FolderEntryDoc & { dir: string }; from: string; left?: boolean | 'changed'; keptAt?: string; folder?: SubfolderMoved; folderLeft?: string;
} | { kept: true; from: string; gone: string[]; left: string[] };
export const folderUnconvert = (id: string, undo: string) => post<FolderUnconverted>('unconvert', { undo }, true, folderScope(id));
/** 新建文件夹：在 dir 里建一个「新建文件夹」（重名加 2、3，也避开旁边页面的名字），答它的相对路径；under 是建在这一篇的子页面文件夹里（madeDir：为它新建的那个文件夹） */
export const folderMkdir = (id: string, dir: string, under?: string) => post<{ dir: string; name: string; madeDir?: string }>('mkdir', { dir, ...(under ? { under } : {}) }, true, folderScope(id));
/**
 * 从系统（资源管理器、访达）拖进侧栏的一个文件或文件夹（tree-drop，用户 2026-12-18 第 76 条；src/server/folder-drop.mjs）：复制进 dir（"" 是根），
 * 原文件不动、不转换格式，重名加 2、3，不覆盖。items 是它和它里面的每一项（path 从它自己的名字起；文件带 transfer.ts uploadFile 的上传编号，文件夹 dir: true）。
 * 答它放在哪儿（path）、叫什么、文件的 id（docId：这一栏列出的文件才有）、里面没放进去的和为什么（left：服务器说的话）
 */
export interface FolderDropped { path: string; name: string; kind: 'file' | 'dir'; docId?: string; left: { path: string; message: string; text?: string; values?: unknown[] }[] }
export const folderDrop = (id: string, dir: string, items: ({ path: string; upload: string } | { path: string; dir: true })[]) => post<FolderDropped>('drop', { dir, items }, true, folderScope(id));
/** 删除时受影响的引用（3p）：有几篇文档的链接指向它（names 是前几篇的名字）、它在不在收藏里 */
export interface FolderReferences extends NotWhole { links: number; names: string[]; favorites: number; collections?: { id: string; title: string; count: number }[] }
/**
 * 移到回收站（3p，docs/folders.md「The lifecycle」Deleting）：进系统回收站（where system，撤销用 undo）；系统回收站用不了时（网络盘等）
 * 什么都没做、答 ask confirm，读者同意后带 gallery 和这次问的 confirm 再问一次，进 Gallery 自己的回收区（where gallery，恢复用 entry.id；
 * 问的时候以后那里换成了别的、或者少了东西，答 409 changed，什么都不动）。partial：跨盘时副本整份进了回收区，原处有文件被别的程序占用或刚改过，留在了原处
 */
/**
 * 页面连同它的子页面文件夹（docs/folders.md「Subpages」）：kind folder-page，dir 是那个文件夹，subpages 是里面几篇文档（提示条的「和它的 N 个子页面」）；
 * lostPart：系统回收站没说两样里哪一样放在哪（page | folder）。文件夹里混着别的文件时先答 ask mixed（askMixed 问，带 folder 再删）
 */
export interface FolderPair { kind?: 'folder-page'; dir?: string; subpages?: number }
export type FolderTrashed =
  | ({ where: 'system'; undo: string | null; lost?: boolean; lostPart?: 'page' | 'folder'; references: FolderReferences; name: string } & FolderPair)
  | ({ ask: 'confirm'; reason: string; references: FolderReferences; confirm?: string } & FolderPair)
  | { ask: 'mixed'; folder?: string; others?: number; names?: string[]; cut?: boolean }
  | ({ where: 'gallery'; entry: TrashEntry; references: FolderReferences; name: string; partial?: number } & FolderPair);
export const folderTrash = (id: string, target: { doc?: string; dir?: string }, gallery = false, confirm?: string, folder?: 'with' | 'without') => post<FolderTrashed>('trash', { limitMB: trashLimitMB(), ...(target.doc ? { slug: target.doc } : { dir: target.dir }), ...(gallery ? { gallery: true } : {}), ...(gallery && confirm ? { confirm } : {}), ...(folder ? { folder } : {}) }, true, folderScope(id));
/**
 * 系统回收站常驻的那个 PowerShell 先起来（tree-place，用户 2026-12-17 第 36 条：放进回收站有明显的延迟）：一行的菜单打开、开始选择多个时问一次，
 * 等真的删的时候不用再等它启动（Windows 上一次约 1.3 秒）。马上回答，什么都不写；别的系统什么都不做
 */
export const folderTrashWarm = (id: string) => post('trash-warm', {}, true, folderScope(id));
/** 撤销一次进系统回收站的删除：从回收站里放回原处，文档的 id、历史版本、图标都跟着回来 */
/** parted：页面和子页面文件夹里有一样已经不在系统回收站里了（page | folder：回不来的那一样），message 照实说 */
export const folderUnrecycle = (id: string, undo: string) => post<{ doc?: FolderEntryDoc & { dir: string } | null; dir?: string; parted?: 'page' | 'folder'; message?: string }>('unrecycle', { undo }, true, folderScope(id));
/** 恢复回收区里本地文件夹的一项（id 带着 ~fp- 前缀）；原来的位置被占了时抛出的错误带 reason taken 和 answer.free（一个没被占的名字）；name：换一个名字恢复 */
export const restoreFolderEntry = (id: string, name?: string) => post<{ entry: TrashEntry; doc?: FolderEntryDoc & { dir: string } | null; dir?: string; file?: string }>('restore', { id, ...(name ? { name } : {}) });
/** 一个文件夹的图标（表情或图标页签的图标，null 去掉）：存在 Gallery 数据目录的 meta.json（dirs，按相对路径），不写进用户的文件夹 */
export const folderDirIcon = (id: string, dir: string, icon: string | null) => post<{ dir: string; icon?: string }>('dir-icon', { dir, icon }, true, folderScope(id));

/* ---------------- 本地文件夹的拖动（阶段 P6，docs/folders.md「Dragging」） ---------------- */

/** 一个文件夹（根是空字符串）里的行按读者拖成的顺序：docs 是文档的 id，folders 是子文件夹的名字（各按现在显示的样子）；答那一层现在的样子 */
export const folderOrder = (id: string, dir: string, order: { docs?: string[]; folders?: string[] }) => post<FolderLevel & { dir: string }>('order', { dir, ...order }, true, folderScope(id));
/**
 * 按锚点挪几行（0.5.2 文件树 ④⑤，POST folder/order { dir, move, before | after | at } 或 { dir, steps }，docs/folders.md「Dragging」）：move 是挪的几行的 key
 * （文档 doc:<文件 id>、文件夹 dir:<路径>），挪到 before / after 那一行的前、后，或这一层的最前、最后（at）；文件夹只挨着文件夹、文档只挨着文档，两种一起挪要用 at。
 * 答这一层现在的版本和撤销用的 undo（原样再发一次就放回去）；锚点或挪的行已经不在这一层了答 409 stale（「列表刚刚变了，请重新拖一次」）
 */
export interface OrderMove { move: string[]; before?: string; after?: string; at?: 'start' | 'end' }
export type OrderBody = OrderMove | { steps: OrderMove[] };
export const folderOrderMove = (id: string, dir: string, body: OrderBody) => post<{ dir: string; version: string; undo: OrderBody & { dir: string } }>('order', { ...body, dir }, true, folderScope(id));
/**
 * 移动到别的文件夹：ask 时什么都没动（别的文档有链接指向它，问要不要一并更新）；moved 时 undo 是撤销用的编号，
 * docs 是动了的文档（文件夹里的每一篇），from、to 是它原来和现在的相对路径
 */
/**
 * 子页面（docs/folders.md「Subpages」）：under 是一个页面的 id 时移进它的子页面文件夹（成为子页面，没有就先建：madeDir）；页面带着它的子页面文件夹一起移时
 * folder 是那个文件夹移动前后的路径；文件夹里混着别的文件时先答 ask mixed（askMixed 问，带 folder 'with' | 'without' 再移）
 */
export interface FolderMoved extends PropsLinks, NotWhole { ask?: boolean | 'mixed'; count?: number; names?: string[]; others?: number; cut?: boolean; pages?: number; moved?: boolean; doc?: FolderEntryDoc & { dir: string }; dir?: string; docs?: (FolderEntryDoc & { dir: string })[]; from?: string; to?: string; undo?: string; updated?: number; missed?: string[]; folder?: string | SubfolderMoved; madeDir?: string }
export const folderMove = (id: string, target: { doc?: string; dir?: string }, to: string, options: { links?: 'update' | 'keep'; place?: { docs?: string[]; folders?: string[] }; under?: string; folder?: 'with' | 'without' } = {}) =>
  post<FolderMoved>('move', { ...(target.doc ? { slug: target.doc } : { dir: target.dir }), to, ...(options.under ? { under: options.under } : {}), ...(options.links ? { links: options.links } : {}), ...(options.place ? { place: options.place } : {}), ...(options.folder ? { folder: options.folder } : {}) }, true, folderScope(id));
/**
/**
 * 移到另一个文件夹时服务器说「Gallery 改不了」的几类（各几处，没有的不写；它自己的和别的文档的都算）：pages 网页，props 属性里的链接，embeds ![[笔记]] 嵌入，
 * pictures 旧文件夹里引用被搬走的图片和附件的地方，drives 在另一个磁盘上的 Markdown 链接（docs/folders.md「Moved into another folder」）
 */
export interface AcrossLeft { pages?: number; props?: number; embeds?: number; pictures?: number; drives?: number }
/** 别的文档里第一处要改的链接：文档名，写在文件里的地址改前、改后（对话框里当例子给读者看） */
export interface AcrossSample { name: string; before: string; after: string }
/**
 * 移到另一个本地文件夹（3p，侧栏跨文件夹拖动「移动文件」）：问的是别的文档里有没有链接指向它，和同一个文件夹里移动一样（0.5.2，askLinks.ts）：
 * ask 时什么都没动，count、names、more、pages、props、propsOnly 数的是别的文档（它自己的链接总是照新位置改，不问），wikis 是别的文档里会从 [[ ]] 转成
 * Markdown 链接的个数，left 是 Gallery 改不了的几类，sample 是第一处要改的链接；inbound、outbound 只为兼容，工作台不再用。
 * moved 时 docs 是它在新文件夹里的样子，copied 是一起复制过去的附件，updated 是别的文档改了几篇，missed 是没能更新的文档名，propsLeft 属性里留着没改的文档名，
 * wikis 实际转了几个（它自己的也算），left 是改不了的几类
 */
export interface FolderMovedAcross extends PropsLinks, NotWhole { ask?: boolean | 'mixed'; broken?: boolean; inbound?: number; outbound?: number; count?: number; names?: string[]; others?: number; cut?: boolean; more?: boolean; pages?: number; wikis?: number; left?: AcrossLeft; sample?: AcrossSample; moved?: boolean; kind?: 'doc' | 'dir'; dir?: string; docs?: (FolderEntryDoc & { dir: string })[]; copied?: string[]; updated?: number; missed?: string[]; kept?: 'changed' | 'partial' | null; folder?: string | SubfolderMoved }
export const folderMoveAcross = (from: string, target: { doc?: string; dir?: string }, to: string, into: string, links?: 'update' | 'keep', folder?: 'with' | 'without') =>
  post<FolderMovedAcross>('folder-move', { from, ...(target.doc ? { slug: target.doc } : { dir: target.dir }), to, into, ...(links ? { links } : {}), ...(folder ? { folder } : {}) });
/** 撤销一次移动：kept 是移动以后又被改过、保留了现在内容的那几篇（只把移动改的链接改回去） */
export const folderUnmove = (id: string, undo: string) => post<{ undone: boolean; doc?: FolderEntryDoc & { dir: string }; dir?: string; docs: (FolderEntryDoc & { dir: string })[]; from: string; to: string; kept: string[]; folder?: SubfolderMoved }>('unmove', { undo }, true, folderScope(id));

/* ---------------- 本地文件夹的批量移动和删除（batch-core，docs/folders.md「Batch operations」，src/server/folder-batch.mjs） ---------------- */

/** 一项：一篇文档（doc- id）、一个文件夹或一个没登记的文件（相对路径）；同一批都在同一栏 */
export type BatchItem = { doc: string } | { dir: string } | { file: string };
/** 预检里的一项：ok 能做、noop 已经在目标里、refused 不能做（reason、message 说为什么）；covered：在同一批选中的文件夹里，随它一起；files：文件夹里有几个文件；was：选中的是一个普通文件（file: 键），它现在是 Gallery 认得的文档，按这篇文档做 */
/** 子页面（docs/folders.md「Subpages」）：with 是页面带着一起的子页面文件夹（subpages 篇文档），mixed 是那个文件夹里混着别的文件（运行前问一次）；跨栏时 along 是那个文件夹自己成的一项跟着哪个页面 */
export interface BatchPlanItem { key: string; kind: 'doc' | 'dir' | 'file'; name: string; path: string; verdict: 'ok' | 'noop' | 'refused'; reason?: string; message?: string; text?: string; values?: unknown[]; covered?: string; files?: number; was?: string; with?: string; subpages?: number; mixed?: { folder: string; others: number; names: string[]; cut?: boolean }; along?: string }
/** 影响：几篇文档、几个文件夹（里面一共几个文件 inside）、几个其他文件、几项不能做，别的文档有几篇链接到它们，删除时还有收藏、合集和系统回收站能不能用 */
export interface BatchImpact { docs: number; dirs: number; files: number; inside: number; refused: number; subpages?: number; links: { count: number; names: string[]; pages?: number; props?: number; propsOnly?: number } & NotWhole; favorites?: number; collections?: { id: string; title: string; count: number }[]; bin?: { ok: boolean; reason?: string } }
export interface BatchPlan { batch: string; op: 'move' | 'trash'; to?: string; items: BatchPlanItem[]; impact: BatchImpact; ask?: 'links'; mixed?: { key: string; folder: string; others: number; names: string[]; cut?: boolean }[] }
/** 执行后一项的结果：done、skipped（选中以后变了、已经在那里）、failed、cancelled（点了停止）；from、to：移动前后的相对路径；where、entry：删除进了哪个回收站 */
export interface BatchResult { key: string; state: 'done' | 'skipped' | 'failed' | 'cancelled'; reason?: string; message?: string; text?: string; values?: unknown[]; covered?: string; from?: string; to?: string; doc?: string; docs?: { id: string; from?: string; to?: string }[]; where?: 'system' | 'gallery'; undo?: boolean; lost?: boolean; entry?: TrashEntry; partial?: number; bin?: string; dir?: { from: string; to?: string }; subpages?: number }
/** ask：别的文档有链接指向它们，什么都没动；binAsk：系统回收站收不下的几项，各带自己的确认（带 gallery 和 only 再跑一次，进 Gallery 回收区） */
export type BatchRan = { ask: 'links'; count: number; names: string[]; pages?: number; props?: number; propsOnly?: number } | { ask: 'mixed'; folder?: string; others?: number; names?: string[]; cut?: boolean } | { ask?: undefined; results: BatchResult[]; undo: boolean; binAsk?: { key: string; reason: string; confirm: string }[]; partial?: boolean; reading?: boolean; updated?: number; missed?: string[]; propsLeft?: string[] };
export interface BatchUndone { results: { key: string; state: 'undone' | 'failed'; reason?: string; message?: string; text?: string; values?: unknown[]; retry?: boolean; from?: string; to?: string; docs?: { id: string; from?: string; to?: string }[] }[]; kept: string[]; retry: boolean; undo: boolean }
export const folderBatchPlan = (id: string, op: 'move' | 'trash', items: BatchItem[], to?: string) => post<BatchPlan>('batch-plan', { op, items, ...(to !== undefined ? { to } : {}) }, true, folderScope(id));
/**
 * 删除的预检：能不能删、各有什么，查清楚了马上答；哪些文档链接到它们（links）、系统回收站收不收（bin）另外查，folderBatchImpact 各问一次，
 * 查到了才答（大文件夹里要问遍所有笔记，Windows 上系统回收站的 PowerShell 也要先启动）
 */
export type BatchLinks = BatchImpact['links'];
export type BatchTrashPlan = Omit<BatchPlan, 'impact'> & { impact: Omit<BatchImpact, 'links' | 'bin'> };
export const folderBatchTrashPlan = (id: string, items: BatchItem[]) => post<BatchTrashPlan>('batch-plan', { op: 'trash', items, later: true }, true, folderScope(id));
export const folderBatchImpact = <Of extends 'links' | 'bin'>(id: string, batch: string, of: Of) => post<Pick<Required<BatchImpact>, Of>>('batch-impact', { batch, of }, true, folderScope(id)).then(answer => answer[of]);
export const folderBatchRun = (id: string, batch: string, options: { links?: 'update' | 'keep'; gallery?: boolean; confirms?: Record<string, string>; only?: string[]; folder?: 'with' | 'without' } = {}) => post<BatchRan>('batch-run', { batch, limitMB: trashLimitMB(), ...options }, true, folderScope(id));
/** 进度：发出 batch-run 以后每 400 ms 问一次 */
export const folderBatchStatus = (id: string, batch: string) => folderGet<{ batch: string; op: string; total: number; done: number; running: boolean; cancelled: boolean }>(id, `batch?id=${encodeURIComponent(batch)}`);
/** 停止：正在做的那一项做完，后面的不动 */
export const folderBatchCancel = (id: string, batch: string) => post<{ running: boolean }>('batch-cancel', { batch }, true, folderScope(id));
export const folderBatchUndo = (id: string, batch: string, only?: string[]) => post<BatchUndone>('batch-undo', { batch, ...(only ? { only } : {}) }, true, folderScope(id));
/* 移到另一栏（batch-across，docs/folders.md「Into another column」，src/server/folder-batch-across.mjs）：一批一条路由，逐项移动，没有撤销 */
/**
 * 别的文档里指向它们的链接（0.5.2：问法照同一个文件夹，askLinks.ts）：count、names、more、pages、props、propsOnly 数的是别的文档，wikis、left、sample 同 FolderMovedAcross；
 * inbound、outbound、within 只为兼容，工作台不再用
 */
export interface BatchAcrossLinks extends NotWhole { inbound: number; outbound: number; within: number; count: number; names: string[]; more: boolean; pages?: number; props?: number; propsOnly?: number; wikis?: number; left?: AcrossLeft; sample?: AcrossSample }
export interface BatchAcrossPlan { batch: string; op: 'across'; from: string; to: string; into: string; items: BatchPlanItem[]; impact: Omit<BatchImpact, 'links'> & { links: BatchAcrossLinks }; ask?: 'links'; mixed?: BatchPlan['mixed'] }
/** 一项的结果再加：copied 一起复制到新位置 assets/ 的附件、missed 没能改好附件地址的文档、across 跨盘复制的、kept 原件没能拿走（说法同 FolderMovedAcross） */
export type BatchAcrossResult = BatchResult & { copied?: string[]; missed?: string[]; across?: boolean; kept?: 'changed' | 'partial' | null; backAs?: string; left?: string[]; stranded?: 'gone' | 'changed'; refusals?: string[] };
/**
 * ask：别的文档里有链接要改、或有 Gallery 改不了的，什么都没动（links: 'update' | 'keep' 再跑一次）；docs 是移过去的每一篇在新一栏里的样子；
 * updated、missed、propsLeft、wikis、left 同 FolderMovedAcross（一批合起来的）；unasked：停下或有几项没移成，没问过就断开的链接（在哪几篇里）
 */
export type BatchAcrossRan = ({ ask: 'links'; broken: true } & BatchAcrossLinks) | { ask: 'mixed'; folder?: string; others?: number; names?: string[]; cut?: boolean } | { ask?: undefined; results: BatchAcrossResult[]; docs: (FolderEntryDoc & { dir: string })[]; undo: false; unasked?: { count: number; names: string[]; more: boolean }; partial?: boolean; reading?: boolean; updated?: number; missed?: string[]; propsLeft?: string[]; wikis?: number; left?: AcrossLeft };
export const folderBatchAcrossPlan = (from: string, items: BatchItem[], to: string, into: string) => post<BatchAcrossPlan>('folder-batch-across', { step: 'plan', from, items, to, into });
export const folderBatchAcrossRun = (batch: string, options: { links?: 'update' | 'keep'; only?: string[]; folder?: 'with' | 'without' } = {}) => post<BatchAcrossRan>('folder-batch-across', { step: 'run', batch, ...options });
/** 进度：发出 run 以后每 400 ms 问一次（同 folderBatchStatus） */
export const folderBatchAcrossStatus = (batch: string) => get<{ ok: boolean; batch: string; op: string; total: number; done: number; running: boolean; cancelled: boolean }>(`folder-batch-across?id=${encodeURIComponent(batch)}`);
export const folderBatchAcrossCancel = (batch: string) => post<{ running: boolean }>('folder-batch-across', { step: 'cancel', batch });
/** 「移动到…」列出的文件夹（这一栏列出的，按名字筛，最多 200 个；cut 是没列出的个数） */
/** 「移动到…」的文件夹列表；pages：其中和一页配上的同名文件夹（子页面，S3）是哪一页（它那一行的 id、文件名、格式、图标），列表里显示成那一页 */
export interface FolderDirPage { id: string; name: string; format: string; icon?: string }
export const folderDirs = (id: string, q = '') => folderGet<{ dirs: string[]; cut: number; pages?: Record<string, FolderDirPage> }>(id, `dirs?q=${encodeURIComponent(q)}`);
/** 文件夹设置（project.json，存在 Gallery 的数据目录里） */
/** hidden：侧栏、搜索、@ 提及里不列的格式（MF-1「显示哪些格式」，格式注册表的 id；Gallery 文档不在其中）。subpages：同名文件夹作为子页面（默认开，只在关掉时存 false，docs/folders.md「Subpages」） */
/** 文件夹自己添加的一种格式（0.5.2，显示的格式 › 添加新格式；src/shared/custom-formats.mjs）：id、名字、后缀（小写、带点） */
export interface FolderFormat { id: string; name: string; extensions: string[] }
export interface FolderSettings { exclude: string[]; gitignore: boolean; remoteImages: boolean; trust: 'restricted' | 'trusted'; hidden: string[]; subpages?: boolean; formats?: FolderFormat[] }
/**
 * unread：文件夹自己的设置文件（.gitignore、Obsidian 的 .obsidian/app.json）太大（超过 1 MB）、指到文件夹外面或读不了，按没有处理的那几个。
 * leftovers：迁移留在这个文件夹里的旧资料（只在有的时候，或读者说过收不收的时候）：卡片里「收起迁移留下的旧资料」那个开关
 */
export interface FolderSettingsAnswer { settings: FolderSettings; unread?: { file: string; problem: 'large' | 'outside' | 'unreadable' }[]; leftovers?: { state: LeftoversState; count: number } }
export const folderSettings = (id: string) => folderGet<FolderSettingsAnswer>(id, 'settings');
export const setFolderSettings = (id: string, change: Partial<FolderSettings>) => post<FolderSettingsAnswer>('settings', change, true, folderScope(id));
/**
 * 迁移留在文件夹里的旧资料（docs/folders.md「What the migration left」）：旧版工作区迁移时留在原处的导出件、文档旧文件夹里的素材、工具目录。
 * state：读者说过的（hidden 收起来了，shown 不用、照常列出，null 还没说过：侧栏给一次提示）；count：侧栏里它们占的行数；
 * dirs：按第一层分的个数（文件夹带 /，根上的文件是它的名字），多的在前
 */
export type LeftoversState = 'hidden' | 'shown' | null;
export interface FolderLeftovers { state: LeftoversState; count: number; dirs: { dir: string; count: number }[]; migrations: string[] }
export const folderLeftovers = (id: string) => folderGet<FolderLeftovers>(id, 'leftovers');
/** 收起来（hidden，按现在核对得上的那一份记下）、不用（shown）、撤销（null：回到还没说过） */
export const setFolderLeftovers = (id: string, state: LeftoversState) => post<FolderSettingsAnswer>('settings', { leftovers: state }, true, folderScope(id));
/** 从侧边栏移除这个本地文件夹（只取消登记，Gallery 存的东西都留着）：答它的路径和它前面的那一栏（撤销时放回那里） */
export const removeFolder = (id: string) => post<{ root: string; after: string | null }>('folder-remove', { id });
/** 本地文件夹的根换成了另一个文件夹（侧栏那一栏问的）：接回（rejoin）或重新添加（readd，给新 id），见 src/workbench/service.mjs folder-root */
export const folderRootChoice = (id: string, action: 'rejoin' | 'readd') => post<{ id: string; column: string | null }>('folder-root', { id, action });

/**
 * 合集（3b，docs/folders.md「Collections」）：GET 读全部（on 为 false：统一文件夹的开发开关没开，侧栏里没有合集）；candidates：一条缺失的引用可能是哪个文件。
 * POST 一次修改（op：create（带 parent 是新建子合集）、rename、order（子合集拿出来成为顶层的合集）、nest（顶层的合集放进另一个，成为子合集）、delete、restore、
 * add、move（带 to 是挪进同一个合集里的另一个子合集）、remove、home、repoint，src/server/collections.mjs），回答带改完以后的全部合集
 */
export const collections = () => get<{ on: boolean; collections: CollectionInfo[] }>('collections');
export const collectionCandidates = async (file: string, native?: string) => (await get<{ candidates: CollectionCandidate[] }>(`collections?candidates=${encodeURIComponent(file)}${native ? `&native=${encodeURIComponent(native)}` : ''}`)).candidates;
export type CollectionChanged = { collections: CollectionInfo[]; id?: string; added?: string; already?: string; removed?: unknown; index?: number; before?: unknown; gone?: string[]; merged?: boolean };
export const changeCollection = (op: string, body: Record<string, unknown> = {}) => post<CollectionChanged>('collections', { op, ...body });

/**
 * 迁移卡片（4a-2，docs/folders.md「The migration card」）：GET 读按名字找到的旧版内容、gallery migrate 写的状态文件和卡片自己的那份（统一文件夹的开发开关关着时 on: false）；
 * POST 只改卡片自己的那份：later（这些旧版内容点了「稍后」）、again（提示再出现）、seen（这个迁移在这个状态下收起过）。卡片不执行迁移
 */
export const migrationFacts = () => get<{ on: boolean; found?: MigrationFound; card?: MigrationCardState; migrations?: Migration[] }>('migration');
export const changeMigrationCard = (change: { later: string[] } | { again: true } | { seen: { id: string; status: MigrationStatus } }) => post<{ card: MigrationCardState }>('migration', change);
/** 完成的迁移卡片上备份旁边的「显示」：服务按这个迁移的状态文件找到它的备份，在系统的文件管理器里打开 */
export const revealMigrationBackup = (id: string) => post<RevealAnswer>('migration', { reveal: id });
/**
 * 迁移卡片的「开始迁移」「继续迁移」（4a-2，POST /__gallery/migrate，服务里跑，关掉窗口不影响）：source 是发现的那一处（旧版工作区的 ws- id、
 * 有旧版文档的本地文件夹的 fp- id、默认文件夹的 default），服务当场出计划接着执行；id 是一份已有的计划（或停下的迁移）。答 { id }；
 * 不能执行时抛出带 reason（挡住的原因的 code、home、busy、source……）和整个回答（answer.id：那份计划、正在跑的那个）的错误
 */
export async function startMigration(target: { source: string } | { id: string }, retry = true): Promise<{ id: string }> {
  const token = await editToken();
  const response = await fetch('/__gallery/migrate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token },
    body: JSON.stringify({ ...target, from: 'workbench' }),
  }).catch(() => { throw offline(); });
  const body = await answer<{ id: string }>(response);
  if (!body.ok && body.reason === 'token' && retry) {
    cachedToken = null;
    return startMigration(target, false);
  }
  if (!body.ok) throw Object.assign(new Error(told(body) ?? REASONS[body.reason ?? ''] ?? t('操作没有成功（{0}）', body.reason)), { reason: body.reason, answer: body });
  return body;
}
/**
 * 收藏里本地文件夹的文档（3f，docs/folders.md「Favorites」）：GET 读存着的收藏（文件现在的条目）和其中每篇文件夹文档现在在哪、叫什么、缺不缺
 * （on 为 false：本地文件夹关着，或在沙盒里）；candidates：缺失的那一篇可能是哪个文件（和合集的一样）。指向候选是 POST pending（登记表的 decide）
 */
export const favoriteFiles = () => get<{ on: boolean; favorites: string[]; files: FavoriteFile[] }>('favorites');
export const favoriteCandidates = async (file: string) => (await get<{ candidates: CollectionCandidate[] }>(`favorites?candidates=${encodeURIComponent(file)}`)).candidates;
/**
 * 几篇文件夹文档（条目 ~fp-<文件夹 id>/<文件 id>）现在在哪、叫什么、缺不缺（窗口的标签跟着文件走，state/tabFiles.ts，docs/workbench.md「A tab follows its file」）：
 * 和收藏的一样解析，一个条目一个回答，只读。on 为 false：本地文件夹关着，或在沙盒里
 */
export const resolveEntries = (entries: string[]) => get<{ on: boolean; files: TabFile[]; scanning?: boolean }>(`resolve?${entries.map(entry => `entry=${encodeURIComponent(entry)}`).join('&')}`);
export const resolvePage = async (page: string) => (await get<{ entry?: string | null }>(`resolve?page=${encodeURIComponent(page)}`)).entry;
export const decidePending = (fileId: string, accept: string) => post<{ record: { fileId: string; folder: string | null; path: string; state: string } }>('pending', { fileId, accept });

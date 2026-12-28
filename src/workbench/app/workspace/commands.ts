import { chooseLanguage, keptLanguage, language } from '../../../shared/i18n/index.mjs';
import { KEYS, OLD_KEYS } from '../../../shared/renamed-storage.mjs';
import { kindOf } from '../../../shared/import-types.mjs';
import { namesIn, pictureName } from '../../../shared/dropped-files.mjs';
import { pageStem } from '../../../shared/subpages.mjs';
import { askChecks, askText, choose } from '../components/Dialog';
import { createStore } from '../lib/store';
import { hideToast, toast } from '../components/Toast';
import { leaveReport, saveReport, savedIn } from '../session/guard';
import { can, sessionStore } from '../session/sessionStore';
import { currentDocument, currentEntry, currentPage, goneQuietly, leaveForTrash, moveAddress, navStore, openCustomPage, openReport, revealShown } from '../state/navigation';
import { bindFocused, focusedPane, type PaneId } from '../session/panes';
import { bindPane, paneShowing, panesShown, paneState, waitForPane } from '../session/panes';
import { paneFrame } from '../session/frames';
import { leaveBeside, paneBeside } from '../state/splitNav';
import { openSection, setExpandedKey, treeStore } from '../state/tree';
import * as api from './api';
import { acrossAfterLines, acrossUndoSaid, askLinks, askMixed, linksUnseenSaid, missedBesidesPages, notWholeSaid, propsLeftSaid, unreadSaid, whileReading } from './askLinks';
import * as M from './meta';
import { columnShown, draftParts, firstPage, followFavorites, learnFolderDocs, pageOf, pageTitle, refreshWorkspace, updateMeta, workspaceStore } from './store';
import { folderKey, foldersStore, followFolderKeys, hideTrashing, loadFresh, loadLevel, reloadEntries, reorderLevel, revealFolderDoc, setFolderIcon, settleTrashing, showTrashing } from '../state/folders';
import { exportFile, pageMarkdown, pageRich, uploadFile, type ExportOptions } from './transfer';
import { richNotesSaid } from '../../../shared/rich-notes.mjs';
import { writeInto, type DirectoryHandle } from './exportFolder';
import type { Column, DocLook } from './types';
import { lookOf } from '../../../shared/document-look.mjs';
import { externalOf, formatById, formatOf } from '../../../shared/format-rows.mjs';
import { renamePlan } from '../../../shared/conversions.mjs';
import { SHEET_EDITS_KEPT } from '../../../shared/save-receipt.mjs';
import { t, told } from '../../../shared/i18n/index.mjs';
import { fileOfEntry, isPreviewGrantId } from '../../../shared/project-id.mjs';

/**
 * 界面调用的高层命令。
 * - 收藏、栏的顺序只改侧栏的目录（outline.json 的栏、收藏），不动文件
 * - 文件夹里的文件操作（新建、复制、改名、移动、删除、恢复、导入、导出）由服务执行（文件夹的运行时），完成后重新读取那一层
 * - 会关闭当前文档的操作，先经过 leaveReport()；用到当前文档源文件的操作（复制、导出），先保存还在等的修改
 */

const fail = (error: unknown) => toast((error as Error).message || t('操作失败'));

export const toggleFavorite = (slug: string) => updateMeta(m => M.toggleFavorite(m, slug));
export const placeFavorite = (slug: string, ref: string | null, pos: 'before' | 'after') => {
  openSection('fav');
  return updateMeta(m => M.placeFavorite(m, slug, ref, pos));
};

/** 「新建」能建的几种（服务器的 src/shared/new-kinds.mjs：Gallery 文档、Markdown、CSV、JSONL、Excel 工作簿、文本、JSON、YAML、LaTeX；tests/unit/new-kinds.mjs 查两边一致） */
export type NewFormat = 'gallery-html' | 'markdown' | 'csv' | 'jsonl' | 'xlsx' | 'text' | 'json' | 'yaml' | 'latex';

/**
 * 本地文件夹的 ＋ 和「新建」菜单里选了一种以后（栏标题上的建在根目录，文件夹那一行上的建在那个文件夹里；docs/folders.md「New documents」）：
 * 服务器在那里建一个新文件（未命名.html、未命名.md、未命名.csv、未命名.jsonl、未命名.txt，重名加 2、3），马上打开。
 * Gallery 文档和 Markdown 光标在大标题上，第一次起好标题时文件按标题改名一次（页面问服务器：folder-doc.mjs）；
 * 别的格式没有标题：建好、打开页面以后答它的 entry，调用的人（侧栏的菜单）让那一行进入改名。MF-17：每次都问是哪一种，不再记着上次建的
 */
/**
 * under（新建子页面，S3，docs/folders.md「Subpages」）：一页的文件 id，建进它的同名文件夹（dir 是那个文件夹的路径，还没有时服务器先建），排在最后；
 * 那一页所在的那一层也马上重新读（它这才有了展开箭头）
 */
export async function createFolderDoc(id: string, dir: string, format: NewFormat = 'gallery-html', after: string | null = null, under?: string): Promise<string | null> {
  await leaveReport();
  try {
    // 那一行排在哪（tree-place）：after 那一篇的下面，没有就是那个文件夹的最后
    const doc = await api.folderNew(id, dir, format, after ? { after } : {}, under);
    learnFolderDocs(id, null, [doc]);
    dir = doc.dir ?? dir;
    if (under) void loadLevel(id, parentDir(dir), true);
    const entry = `~${id}/${doc.id}`;
    // 文件夹设置不显示的格式（A3，Q7）：照样建好、马上打开，侧栏里没有那一行，不进改名；底部说一次在哪里看得到，顶栏「···」里有「文件夹设置…」（DocNotice.tsx）
    if (doc.unlisted) {
      await openReport(entry, { skipGuard: true });
      return null;
    }
    revealFolderDoc(id, dir);
    // 那一行读出来、画出来以后滚到看得见的地方（tree-place 检查：建在屏幕外时也看得见它在哪；打开它的那一刻侧栏还没有那一行，SidebarTree.tsx 滚不到）
    const listed = loadFresh(id, dir);
    const shown = () => void listed.then(() => requestAnimationFrame(() => revealShown(entry)));
    if (format === 'gallery-html' || format === 'markdown') {
      await openReport(entry, { skipGuard: true });
      shown();
      void editReportTitle(entry, { quiet: true });
      return null;
    }
    // 没有标题的格式：那一行先在侧栏里读出来、页面打开好（页面起来后才轮到改名框拿焦点），再让它改名
    await listed;
    await openReport(entry, { skipGuard: true });
    shown();
    await waitForPane(focusedPane(), s => s.slug === entry && s.connected, 8000); // 打开它的那一栏（等的时候焦点换走了也是它）
    return entry;
  } catch (error) { fail(error); return null; }
}

/** 键盘给显示着 entry 的那一页（没有显示着它的就不动）：工作簿的页面接过来放在选中的格子上（src/editor/page/sheet-view/index.mjs） */
export function keysToPage(entry: string) {
  const pane = paneShowing(entry);
  if (pane) paneFrame(pane)?.focus({ preventScroll: true });
}

/**
 * 侧栏头部的「新建」、桌面版的 Ctrl/⌘+N 和空白页的「新建文档」（阶段 3c，docs/folders.md「One entry」；MF-17 起弹菜单）建在哪（newDocPlace）：
 * 一个文件夹也没有时答 null，「新建」那里打开「添加文件夹…」
 */
export const newPlace = () => newDocPlace(workspaceStore.get(), currentEntry());

/** 新文件建在哪：id 那一栏 dir 那个文件夹（根是空字符串）里，after 那一篇（文件 id）的下面；after 是 null 时排在那个文件夹的最后 */
export interface NewDocPlace { id: string; dir: string; after: string | null }

/**
 * 「新建」建在哪（tree-place，用户 2026-12-17 第 37 条，docs/workbench.md「Where a new file goes」）：当前开着一个文件（侧栏里选中的那一行）时，
 * 新文件建在它所在的文件夹里、紧排在它下面；没有开着的文件时，建在默认文件夹（「我的文档」，登记着、找得到时）的最后，再没有就是侧栏里第一个找得到的文件夹的最后；
 * 一个也没有：null。“开着的文件”只认侧栏里有那一行的：只读的（旧版 Gallery 文档、版本库等侧栏不列的 unlisted、附件的 assets/ 里的）、没登记的文件
 * （「全部文件」里的）、单独打开的文件、开着的自定义页或扩展页都不算，回到默认文件夹的最后。不建目录，不偷偷重建移除了的默认文件夹。
 * 以后的子页面（一篇文档下面的子页面放在和它同名的文件夹里）在这里接：开着的文件是哪一篇、建到哪个文件夹、排在谁后面，都在这一个函数里定
 */
export function newDocPlace(ws: ReturnType<typeof workspaceStore.get>, open: string | null): NewDocPlace | null {
  const usable = (id: string | undefined | null) => Boolean(id && ws.folders[id] && ws.folders[id].there !== false && !ws.folders[id].loose && ws.meta.groups.some(group => group.folder === id && columnShown(group, ws)));
  const doc = open ? ws.reports[open] : undefined;
  const rel = doc?.rel ?? '';
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const row = doc?.kind === 'folder' && usable(doc.workspace) && !doc.unlisted && doc.format !== 'gallery-legacy' && !dir.split('/').some(part => part.toLowerCase() === 'assets');
  if (row) return { id: doc!.workspace!, dir, after: fileOfEntry(open!) };
  const mine = ws.unified?.default?.id;
  if (usable(mine)) return { id: mine!, dir: '', after: null };
  const first = ws.meta.groups.find(group => group.folder && usable(group.folder));
  return first ? { id: first.folder!, dir: '', after: null } : null;
}

/**
 * 换界面的语言（设置 › 语言）：先离开打开着的文档（还在等的修改存掉），记下语言，再重新载入工作台：
 * 每一句话都按新的语言重新生成（报告页也是，它们读同一个设置）。
 */
export async function switchLanguage(code: string) {
  if (code === language) return;
  await leaveOpen();
  chooseLanguage(code);
  location.reload();
}

/** 离开打开着的文档（焦点栏和分屏的另一栏）：还在等的修改先存掉，换语言重新载入之前 */
async function leaveOpen() {
  await leaveReport();
  await leaveBeside(() => true);
}

/**
 * 另一个标签页、桌面版的另一个窗口在设置 › 语言里换了语言（localStorage 的 storage 事件；旧名的键由 renamed-storage.mjs 先搬到新名）：
 * 这一页照 switchLanguage 一样先离开打开着的文档，再重新载入，界面上的字和复制给 Agent 的话一起换成新的语言
 * （用户 2026-12-16：“用户的gallery设置的是英文，那么就是英文的”）。同一种语言不动。返回的函数停下（App 启动时开始听）
 */
export function followLanguage(): () => void {
  let going = false;
  const onStorage = (event: StorageEvent) => {
    if (going || (event.storageArea && event.storageArea !== localStorage)) return;
    if (event.key !== null && event.key !== KEYS.language && event.key !== OLD_KEYS.language) return;
    if (keptLanguage() === language) return;
    going = true;
    void leaveOpen().catch(() => {}).then(() => location.reload());
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

/**
 * 文件夹里一篇 Gallery 文档或 Markdown 的「创建副本」（5a-B，侧栏那一行的菜单）：先存下打开着的这一篇还在等的修改，服务器在它旁边复制一份
 * （POST /__gallery/folder/duplicate），侧栏读那一层，打开副本（侧栏里选中它）
 */
export async function duplicateFolderDoc(id: string, doc: string) {
  const entry = `~${id}/${doc}`;
  await savedFirst(entry); // 焦点栏、分屏的另一栏显示着它的都先存（SV8）；存不进照旧复制文件里的样子
  try {
    const copy = await api.folderDuplicate(id, doc);
    learnFolderDocs(id, null, [copy]);
    await loadLevel(id, copy.dir, true);
    toast(t('已创建副本'), { routine: true });
    await openReport(`~${id}/${copy.id}`);
  } catch (error) { fail(error); }
}

/** 恢复回收区里的一项：文件夹里的（它自己的回收区：恢复回原来的路径，被占了就问新名字），或一个自定义页（回到侧栏头部原来的位置） */
export async function restoreReport(id: string) {
  const listed = workspaceStore.get().trash.find(entry => entry.id === id);
  // 文件夹已经不在侧栏里的一项：只说先把文件夹添加回来（没有它的运行时，Gallery 不往没登记的地方写）
  if (listed?.away) {
    toast(listed.away === 'replaced' && listed.folderRoot ? t('「{0}」原来所在的文件夹已经不在「{1}」了（那里现在是另一个文件夹）：把原来那个文件夹添加回侧栏以后，就能恢复', listed.title, listed.folderRoot)
      : listed.folderRoot ? t('「{0}」所在的文件夹已经从侧栏移除了：把「{1}」添加回侧栏以后，就能恢复', listed.title, listed.folderRoot)
      : t('「{0}」原来所在的文件夹不在侧栏里了：把那个文件夹添加回侧栏以后，就能恢复', listed.title), { duration: 7000 });
    return;
  }
  if (listed?.kind === 'folder-doc' || listed?.kind === 'folder-dir' || listed?.kind === 'folder-file' || listed?.kind === 'folder-page') return restoreFolderTrash(id);
  try {
    const { page } = await api.restore(id);
    await refreshWorkspace();
    toast(t('已恢复「{0}」', pageTitle(page)), { routine: true }); // 侧栏里看得到它回来了
  } catch (error) { fail(error); }
}

/* ---------------- 栏（扩展的栏：改名、删除、条目的顺序；拖动栏标题） ---------------- */

/** Extension edits use the existing service/refresh path, without copying entries into outline.json. */
async function changeExtension(id: string, change: api.ExtensionChange) {
  try { await api.editExtension(id, change); }
  catch (error) { fail(error); }
  await refreshWorkspace();
}
export async function renameExtension(id: string, title: string, baseTitle: string) {
  const extension = workspaceStore.get().extensions.find(entry => entry.id === id);
  const name = title.replace(/\s+/g, ' ').trim();
  if (!extension || extension.error || !name || name === baseTitle) return;
  await changeExtension(id, { title: name, baseTitle });
}
export async function moveExtensionEntry(id: string, entry: string, ref: string, side: 'before' | 'after', baseOrder: string[]) {
  if (entry === ref) return;
  await changeExtension(id, { move: { entry, ref, side }, baseOrder });
}

/** Confirm exactly the displayed source version, so an Agent's edit during the dialog is retained. */
export async function deleteExtension(id: string, entryId?: string) {
  const extension = workspaceStore.get().extensions.find(item => item.id === id);
  if (!extension?.file || !extension.revision) return;
  const entry = entryId === undefined ? null : extension.entries.find(item => item.id === entryId);
  if (entryId !== undefined && !entry) return;
  const choice = await choose({
    title: entry ? t('删除页面「{0}」？', entry.title) : t('删除分栏「{0}」？', extension.title),
    message: entry
      ? t('将从 sidebar.json 删除这个条目及其全部子项，这一栏会在所有文件夹的侧栏一起更新。不会删除网站上的原文档，此操作无法撤销。')
      : t('将删除此分栏的 sidebar.json，这一栏会从所有文件夹的侧栏一起消失。其他文件和网站上的原文档不受影响，此操作无法撤销。'),
    actions: [{ id: 'cancel', label: t('取消') }, { id: 'delete', label: t('删除'), danger: true, primary: true }],
    cancelId: 'cancel',
  });
  if (choice !== 'delete') return;
  await changeExtension(id, { remove: entry ? { entry: entry.id } : 'column', baseFile: extension.file, baseRevision: extension.revision });
}
/** 把一栏挪到第 index 栏之前（按挪之前的顺序数；等于栏数时放最后） */
export const moveColumn = (id: string, index: number) => updateMeta(m => M.moveColumn(m, id, index));
/* ---------------- 网址（扩展条目的「在浏览器中打开」「复制网址」） ---------------- */

/** 在浏览器中打开：新标签页，不带来源，也拿不到工作台 */
export const openInBrowser = (url: string) => { window.open(url, '_blank', 'noopener,noreferrer'); };

/** 复制网址 */
export function copyLinkUrl(url: string) {
  navigator.clipboard.writeText(url).then(() => toast(t('已复制网址')), (error: Error) => toast(t('没有复制：{0}', error.message), { tone: 'error', duration: 5000 }));
}

/* ---------------- 自定义页（侧栏头部那几行的 ··· 和右键菜单，页的顶栏 ···） ---------------- */

/**
 * 新建页面：一个空白的自定义页，放在 after 那一页的下面（页的菜单里点的），不给时放在头部最后；打开它，侧栏里它那一行直接是改名框
 * （标题先是「未命名页面」，全选着，打字就换掉；回车或点别处保存）。页的中间说让 Agent 来写，有一句可以复制的话；有了内容之前没有画布
 */
export async function createCustomPage(after: string | null = null, rename: (slug: string) => void = () => {}) {
  await leaveReport();
  try {
    const page = await api.newPage(t('未命名页面'), after);
    await refreshWorkspace();
    await openCustomPage(page.slug, { skipGuard: true });
    rename(page.slug);
  } catch (error) { fail(error); }
}

/** 自定义页改标题：只写它的 page.json；空的、和原来一样的不改 */
export async function renameCustomPage(slug: string, title: string) {
  const name = title.replace(/\s+/g, ' ').trim();
  if (!name || name === pageOf(slug)?.title) return;
  try {
    await api.renamePage(slug, name);
    await refreshWorkspace();
  } catch (error) { fail(error); }
}

/** 恢复默认卡片说的话：放回了哪些（按界面的语言叫它们）、哪些停用了没放回、哪些在组件列表里关掉了没放回、哪些没能放回；什么都不缺时说都在 */
function restoredNotice({ added, skipped }: api.Restored) {
  const named = (entry: { block: string; name?: { zh: string; en: string } | null }) => entry.name?.[language === 'en' ? 'en' : 'zh'] ?? entry.block;
  const list = (entries: { block: string; name?: { zh: string; en: string } | null }[]) => entries.map(named).join(t('、'));
  const off = skipped.filter(entry => entry.reason === 'disabled');
  const unlisted = skipped.filter(entry => entry.reason === 'unlisted');
  const other = skipped.filter(entry => entry.reason !== 'disabled' && entry.reason !== 'unlisted');
  const parts = [
    ...(added.length ? [t('已放回默认卡片：{0}', list(added))] : []),
    ...(off.length ? [t('{0}已停用，没有放回', list(off))] : []),
    ...(unlisted.length ? [t('{0}在组件列表里关掉了，没有放回', list(unlisted))] : []),
    ...(other.length ? [t('没能放回：{0}', list(other))] : []),
  ];
  return parts.length ? parts.join(t('；')) : t('默认卡片都在，没有要放回的');
}

/**
 * 「恢复默认卡片」（有默认卡片的页的菜单里，page.json 的 defaultCards，默认首页有）：这一页上缺的默认卡片放回空位，
 * 别的卡片和数据都不动（页面服务的 restore-defaults）。由这一页自己做：是它画布的一步，在页面上 Ctrl+Z 能撤销，提示条的撤销也是它
 * （这一步还是最后一步时）；没打开就先打开、等它连上。连不上时工作台自己发，页面看到别人写过就重新显示，这时没有撤销
 */
export async function restoreDefaultCards(slug: string) {
  if (!pageOf(slug)?.defaultCards) return;
  if (currentPage() !== slug && !(await openCustomPage(slug))) return;
  // 打开着它的那一栏（SV8：等它连上的时候读者点进了另一栏，等的、发的、提示条说在哪一栏下方，都还是这一栏）
  const pane = focusedPane();
  const ready = await waitForPane(pane, s => s.slug === `@${slug}` && s.connected && !s.reloading && s.commands.includes('restore-defaults'), 15000);
  const here = bindPane(pane);
  const reply = ready && here.can('restore-defaults') ? await here.command('restore-defaults') : null;
  if (reply && !reply.ok && reply.reason !== 'board') { toast(t('没能恢复默认卡片'), { tone: 'error', pane }); return; }
  if (reply?.ok) {
    const restored = { added: (reply.added ?? []) as api.RestoredCard[], skipped: (reply.skipped ?? []) as api.SkippedBlock[] };
    const cards = restored.added.map(entry => entry.card);
    toast(restoredNotice(restored), cards.length ? {
      pane,
      action: t('撤销'),
      onAction: () => void (async () => {
        // 撤销时显示着这一页的那一栏（换了一栏显示它也找得到）
        const at = paneShowing(`@${slug}`) ?? pane;
        if (!(await waitForPane(at, s => s.slug === `@${slug}` && s.connected && !s.reloading, 8000)) || !can('undo-restore', paneState(at))) return;
        const undone = await bindPane(at).command('undo-restore', { cards });
        // moved-on（之后又有一步）：在页面上按 Ctrl+Z；refused（放回的卡片已经不在或被改过，服务拒绝拿掉）：没有可撤的，Ctrl+Z 会撤到前一步
        if (!undone.ok) toast(undone.reason === 'refused' ? t('放回的卡片之后被改过或拿掉了，没有撤销') : t('这一页之后又改过，在页面上按 Ctrl+Z 撤销'), { pane: at });
      })(),
    } : { pane });
    return;
  }
  try {
    toast(restoredNotice(await api.restoreDefaults(slug)));
  } catch (error) { fail(error); }
}

/**
 * 自定义页移到回收区（首页也一样）：整个文件夹，能恢复（提示条上的撤销，或设置 › 回收区），恢复后回到侧栏头部原来的位置。
 * 打开着的是它的话，换到侧栏头部剩下的第一个页，没有页时换到目录里的第一份
 */
export async function trashCustomPage(slug: string) {
  const isCurrent = currentPage() === slug;
  if (isCurrent) await leaveReport();
  await leaveBeside(shown => shown.kind === 'page' && shown.slug === slug);
  const title = pageTitle(pageOf(slug));
  let result;
  try {
    result = await api.trashPage(slug);
  } catch (error) { fail(error); return; }
  await refreshWorkspace();
  // 没有别的自定义页时，读列表那一下 navigation.ts ensureCurrent 已经去找文件夹里的第一篇打开（5a-P，state/folders.ts firstFolderDoc），这里不用再做什么
  if (isCurrent) {
    const page = firstPage(workspaceStore.get());
    if (page) await openCustomPage(page.slug, { skipGuard: true, push: false });
  }
  const id = 'entry' in result ? result.entry.id : result.undo;
  toast('entry' in result ? t('「{0}」已移至回收区', title) : t('已把「{0}」移到系统回收站', title),
    id ? { action: t('撤销'), onAction: () => void restoreReport(id) } : {});
}

export const trashDeleteBusy = createStore(false);

export async function destroyReport(id: string) {
  const entry = workspaceStore.get().trash.find(e => e.id === id);
  await destroyTrash([id], t('将「{0}」移到系统回收站？', entry?.title ?? t('这份文档')));
}

export async function destroyAllTrash() {
  // Freeze the confirmed set: entries arriving while the dialog is open stay in the trash.
  const ids = workspaceStore.get().trash.map(entry => entry.id);
  await destroyTrash(ids, t('将 Gallery 保留的 {0} 项移到系统回收站？', ids.length));
}

async function destroyTrash(ids: string[], title: string) {
  if (!ids.length || trashDeleteBusy.get()) return;
  trashDeleteBusy.set(true);
  try {
    const choice = await choose({
      title,
      message: t('移出后，请到系统回收站查找。不会清空系统回收站。'),
      actions: [{ id: 'cancel', label: t('取消') }, { id: 'delete', label: t('移到系统回收站'), danger: true, primary: true }],
      cancelId: 'cancel',
    });
    if (choice !== 'delete') return;
    try {
      const away = new Set(workspaceStore.get().trash.filter(entry => entry.away).map(entry => entry.id));
      for (const id of ids) await api.destroy(id, away.has(id));
    } finally {
      // A failed item stops the batch; still show the real remainder after a partial deletion.
      await refreshWorkspace();
    }
  } catch (error) { fail(error); }
  finally { trashDeleteBusy.set(false); }
}

/**
 * 导出（导出对话框的「导出」）：服务器用保存过的源文件做好文件，浏览器下载。打开着的文档先保存还在等的修改
 * （它可能就是要导出的页面或它的子页面）。出错时提示条说原因（例如导出 PDF 时电脑上没有 Chrome 或 Edge）；
 * 没有通过导出前的检查时，对话框说哪一页的哪一处没有通过（这次没有生成文件）。
 */
export async function exportPage(slug: string, options: ExportOptions, place: { folder?: DirectoryHandle | null; refused?: string } = {}) {
  const current = currentDocument();
  if (current && !(await saveReport())) return;
  // 分屏的另一栏显示着要导出的这篇：它的页面也先存完（SV8；焦点栏的上一行存了），存不进不导出
  const beside = paneBeside(shown => shown.kind === 'document' && shown.slug === slug);
  if (beside && !(await savedIn(beside, slug))) return;
  const busy = toast(t('正在导出…'), { duration: 600000 });
  try {
    const { name, blob } = await exportFile(slug, options);
    hideToast(busy);
    // 选过的文件夹：直接写进去（同名的不覆盖）
    if (place.folder) {
      const written = await writeInto(place.folder, name, blob);
      toast(t('已导出到「{0}」：{1}', place.folder.name, written), { duration: 5000 });
      return;
    }
    if (place.refused) toast(t('没有写入「{0}」的权限，已改为浏览器下载', place.refused), { duration: 5000 });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    // 没有通过导出前的检查：说明长（哪一页、哪一行、怎么改），放进对话框读完，不用一闪而过的提示条
    if ((error as { reason?: string }).reason === 'check') {
      hideToast(busy);
      await choose({ title: t('导出失败'), message: (error as Error).message, actions: [{ id: 'ok', label: t('确定'), primary: true }], cancelId: 'ok' });
      return;
    }
    toast(t('导出失败：{0}', (error as Error).message), { tone: 'error', duration: 6000 });
  }
}

/**
 * 导入到本地文件夹（5a-E，docs/folders.md「Importing」）：文件先交给这个服务收下（uploadFile），再由那个文件夹的运行时做成 Gallery 文档
 * （各是单个 .html，放在 dir 里，图片在旁边的 assets/）；做好后侧栏展开到那里、打开第一篇。
 * under（一页那一行的 ＋ 里的「导入」，S3）：导入成那一页的子页面（dir 是它的同名文件夹的路径，还没有时服务器先建），排在最后。
 * 要导入的文件可以是 File，也可以带着它在拖进来、选的文件夹里的路径（{ file, path }：上传时用路径作名字，服务器按每一页写的相对路径找图片，
 * 两个子文件夹里同名的图片不会认错）；folder：这些是一个文件夹里的（拖进来的、「选择文件夹」选的，src/shared/dropped-files.mjs），
 * over：文件夹里超出一次导入上限、没有导入的文件数。
 * 桌面版（import-pictures）：单独拖进来、选的 Markdown 和 HTML 文件，外壳给得出真实路径的（galleryDesktop.pathForFile），一个一个按路径交给
 * 服务器（api.folderImportPath），它自己读，所在文件夹和子文件夹里的图片一起带上；和它一起拖进来、选的图片里它写到名字的，跟着这一篇一起上传
 * （given：文件夹里找不到的、在文件夹外面的，比如 ../pics/a.png、/Users/…/a.png，按名字从这些里找）；给不出路径的（比如从压缩包里直接拖出来的
 * 临时文件）照浏览器的办法上传。一篇一个请求：哪一篇没导入成，别的照常导入，提示里说出没导入的那几篇和原因。
 */
export async function importIntoFolder(chosen: (File | ImportFile)[], id: string, dir: string, under?: string, how: { folder?: boolean; over?: number } = {}) {
  const items = chosen.map(each => (each instanceof File ? { file: each } : each));
  const nameOf = (each: ImportFile) => each.path ?? each.file.name;
  if (!items.some(each => kindOf(nameOf(each)))) { toast(t('不支持的文件类型')); return; }
  const pathFor = how.folder ? null : (window as Window & { galleryDesktop?: { pathForFile?: (file: File) => string } }).galleryDesktop?.pathForFile;
  const onDisk = (each: ImportFile) => {
    if (!pathFor || !['markdown', 'html'].includes(kindOf(each.file.name) ?? '')) return '';
    try { return pathFor(each.file) || ''; } catch { return ''; }
  };
  const byPath = items.map(each => ({ each, path: onDisk(each) })).filter(one => one.path);
  const rest = items.filter(each => !byPath.some(one => one.each === each));
  const pictures = rest.filter(each => pictureName(nameOf(each)));
  // 剩下的里还有要做成页面的文件才上传：按路径导入的 .md 旁边一起选上的图片跟着那一篇上传（given），不再单独上传、也不说「不支持」
  const upload = rest.some(each => kindOf(nameOf(each))) ? rest : [];
  toast(t('正在导入…'), { duration: 600000 });
  const results: { result: api.FolderImported; uploaded: boolean }[] = [];
  const failed: { name: string; message: string }[] = [];
  for (const one of byPath) {
    try {
      // 它写到名字的那几张一起拖进来的图片（文字里出现文件名，原样或百分号转义）
      const named = pictures.length ? await namesIn([one.each.file]) : null;
      const given: string[] = [];
      for (const picture of pictures.filter(each => named?.(nameOf(each)))) given.push(await uploadFile(picture.file, picture.file.name));
      results.push({ result: await api.folderImportPath(id, dir, one.path, t('导入自 {0}'), language, under, given), uploaded: false });
    } catch (error) {
      failed.push({ name: one.each.file.name, message: (error as Error).message });
    }
  }
  if (upload.length) {
    try {
      const uploads: string[] = [];
      for (const each of upload) uploads.push(await uploadFile(each.file, nameOf(each)));
      results.push({ result: await api.folderImport(id, dir, uploads, t('导入自 {0}'), language, under), uploaded: true });
    } catch (error) {
      failed.push({ name: upload.length === 1 ? upload[0].file.name : t('其余 {0} 个文件', upload.length), message: (error as Error).message });
    }
  }
  if (!results.length && failed.length) {
    toast(t('导入失败：{0}', failed.length === 1 && !byPath.length ? failed[0].message : failedWords(failed)), { tone: 'error', duration: 6000 });
    return;
  }
  const result = {
    docs: results.flatMap(one => one.result.docs),
    pages: results.reduce((sum, one) => sum + one.result.pages, 0),
    // 文件夹里没被哪一页用到的图片不算「不支持」：只是没用上
    skipped: results.flatMap(one => one.result.skipped).filter(name => !(how.folder && pictureName(name))),
    missing: results.flatMap(one => one.result.missing ?? []),
    away: results.flatMap(one => one.result.away ?? []),
    inert: results.reduce((sum, one) => sum + (one.result.inert ?? 0), 0),
  };
  if (!result.pages) {
    toast(failed.length ? t('导入失败：{0}', failedWords(failed)) : t('不支持的文件类型'), failed.length ? { tone: 'error', duration: 6000 } : undefined);
    return;
  }
  learnFolderDocs(id, null, result.docs);
  if (under) dir = result.docs[0]?.dir ?? dir;
  revealFolderDoc(id, dir);
  void loadLevel(id, dir, true);
  reloadLevels(id);
  if (result.docs[0]) await openReport(`~${id}/${result.docs[0].id}`);
  // 没带进来的图片怎么补：拖进来的文件夹、按路径导入的只带它所在文件夹里的；上传的单个 .md 说四种带上图片的办法（桌面版里拖进来的给不出路径时不提桌面版）
  const uploadedMissing = results.some(one => one.uploaded && one.result.missing?.length);
  const why = how.folder ? 'folder' : uploadedMissing ? (pathFor ? 'desktop' : 'browser') : 'path';
  imported(items, result, why, how.over ?? 0, failed);
}

/** 没导入成的那几篇，各带原因：「x.md（原因）、y.html（原因）」 */
// 服务的话里带着文件的完整路径时（「没有这个文件：<完整路径>」，命令行要它），提示里只留前半句：名字已经在前面了
const failedWords = (failed: { name: string; message: string }[]) => failed.map(one => {
  const at = one.message.indexOf('：');
  const why = at > 0 && /[\\/]/.test(one.message.slice(at)) && one.message.endsWith(one.name) ? one.message.slice(0, at) : one.message;
  return t('{0}（{1}）', one.name, why);
}).join(t('、'));

/** 要导入的一个文件，带着它在拖进来、选的文件夹里的路径（单独选的没有） */
export interface ImportFile { file: File; path?: string }

/**
 * 导入完的通知（一个提示条，不弹框）：主句说导入了什么、几个文件不支持、几张图片没带进来（在文件夹外面的和真找不到的分开说）、
 * 去掉了几处会运行的代码、文件夹里超出上限没导入的文件数、哪几篇没导入成；有图片没带进来时，下面一行小字说文档里留着空的图片块
 * （可以再补图），和怎么把它们带上（why，见 importIntoFolder）。名字最多列三个，多的说「等」
 */
function imported(files: ImportFile[], result: { pages: number; skipped: string[]; missing?: string[]; away?: string[]; inert?: number }, why: 'browser' | 'desktop' | 'path' | 'folder', over: number, failed: { name: string; message: string }[] = []) {
  const missing = result.missing ?? [];
  const away = (result.away ?? []).filter(name => missing.includes(name));
  const lost = missing.filter(name => !away.includes(name));
  const list = (names: string[]) => (names.length > 3 ? t('{0} 等', names.slice(0, 3).join(t('、'))) : names.join(t('、')));
  const uploaded = why === 'browser' || why === 'desktop';
  const missed = !missing.length ? ''
    : uploaded || (away.length && lost.length) ? t('{0} 张图片没有带进来：{1}', missing.length, list(missing))
      : away.length ? t('{0} 张图片在文件夹外面，没有带进来：{1}', away.length, list(away))
        : t('{0} 张图片没有找到：{1}', lost.length, list(lost));
  const detail = !missing.length ? undefined
    : why === 'browser' ? t('文档里留着空的图片块，可以再补图；要带上它们，把图片和文件一起拖进来、拖入整个文件夹、在桌面版里导入，或者把它所在的文件夹添加到侧栏')
      : why === 'desktop' ? t('文档里留着空的图片块，可以再补图；要带上它们，把图片和文件一起拖进来、拖入整个文件夹，或者把它所在的文件夹添加到侧栏')
        : why === 'folder' ? t('文档里留着空的图片块，可以再补图；只带拖进来的文件夹里的图片')
          : t('文档里留着空的图片块，可以再补图；只带文件所在的文件夹和子文件夹里的图片，和一起拖进来的图片');
  const inert = result.inert ? ` · ${t('不是本机导出的文件，已去掉其中 {0} 处会运行的代码（脚本、事件属性等），它自己画的图表不会显示', result.inert)}` : '';
  const left = over ? ` · ${t('文件夹里的文件太多，还有 {0} 个没有导入', over)}` : '';
  const notDone = failed.length ? ` · ${t('没有导入：{0}', failedWords(failed))}` : '';
  const tail = inert + left + notDone;
  const long = Boolean(missed || tail);
  const opts = { ...(detail ? { detail } : {}), ...(missed ? { duration: 12000 } : long ? { duration: 10000 } : {}) };
  // 只有一个要做成页面的文件（一个 .md 连同它的图片、只有一篇的文件夹）：说它的名字
  const pageFiles = files.filter(each => kindOf(each.path ?? each.file.name));
  if (result.skipped.length) toast(t('已导入 {0} 个页面，{1} 个文件不支持：{2}', result.pages, result.skipped.length, result.skipped.join(t('、'))) + (missed ? ` · ${missed}` : '') + tail, { duration: long ? 10000 : 6000, ...opts });
  else if (missed) toast(t('已导入，{0}', missed) + tail, opts);
  else if (pageFiles.length === 1) toast(t('{0}已成功导入', pageFiles[0].file.name) + tail, opts);
  // 有没导入成的：说导入了几个，免得「你的文件已成功导入」听着像全都成了
  else toast((result.pages > 1 || failed.length ? t('已导入 {0} 个页面', result.pages) : t('你的文件已成功导入')) + tail, opts);
}

/**
 * 复制页面内容：整页转成 Markdown 放进剪贴板（src/transfer/markdown.mjs；服务器用保存过的源文件转换，打开着的这页先保存；
 * 图片、文件链接到本地服务的地址，图表是它的表格）。要在点菜单的那一刻同步调用：剪贴板当场就开始写
 * （ClipboardItem 等文字转换好），浏览器才认它是用户的操作。
 */
export function copyPageContent(slug: string, sheet?: PaneId) {
  let failed: Error | null = null;
  // 显示着它的那一栏（发起时的，SV8）：提示条在它下方；焦点栏、分屏的另一栏显示着它的都先存完（savedFirst）
  const at = sheet ?? paneShowing(slug);
  const where = at ? { pane: at } : {};
  const text = (async () => {
    // The click belongs to the workbench. Ask the sheet for its text and write here while focused.
    if (sheet) {
      const page = bindPane(sheet);
      if (page.slug !== slug || !page.alive()) throw new Error(t('页面没有回应，再试一次'));
      const reply = await page.command('data-tool', { tool: 'copy-sheet' });
      if (!reply.ok || typeof reply.text !== 'string') throw new Error(typeof reply.message === 'string' ? reply.message : t('没能读到这些格子，没有复制'));
      return reply.text;
    }
    if (!(await savedFirst(slug))) throw new Error(t('这页还有修改没有保存'));
    return pageMarkdown(slug);
  })().catch((error: Error) => { failed = error; throw error; });
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
    : text.then(value => navigator.clipboard.writeText(value));
  written.then(
    () => toast(sheet ? t('已复制内容') : t('已复制页面内容'), where), // 剪贴板里有什么看不见：减少通知也说
    (error: Error) => toast(t('没有复制：{0}', (failed ?? error).message), { tone: 'error', duration: 5000, ...where }),
  );
}

/** 另存一份改之前的…（Excel 工作簿的「更多」）：那一栏的页面请服务把留着的那一份放在工作簿旁边，放好了、没放成都由它说 */
export function keepWorkbookOriginal(slug: string, sheet: PaneId) {
  const page = bindPane(sheet);
  const gone = () => toast(t('页面没有回应，再试一次'), { tone: 'error', pane: sheet });
  if (page.slug !== slug || !page.alive()) return gone();
  page.command('data-tool', { tool: 'original' }).then(reply => { if (reply.reason === 'timeout' || reply.reason === 'gone') gone(); }, gone);
}

/**
 * 复制为富文本（Gallery 文档、Markdown 的「更多」，docs/workbench.md「Import and export」）：整页转成别的程序能粘贴的 HTML 和文字，放进剪贴板
 * （src/transfer/rich/：标题、列表、表格、链接、代码照原样，图片和图表的图嵌在里面，公式有图就是图；粘贴到飞书、微信、Word、邮件）。
 * 服务器用保存过的源文件转换，所以显示着它的那一栏（点菜单时的那一栏：bindFocused；分屏的另一栏也显示着它时那一栏也算）先把还在等的修改存进文件，
 * 存不进就不复制（saveReport 已经说了原因）。和 copyPageContent 一样要在点菜单的那一刻同步调用：剪贴板当场开始写（ClipboardItem 等转换好，
 * 图表的图要几秒），浏览器才认它是用户的操作。超过半秒没好先说「正在准备富文本…」；好了说「已复制为富文本」和图表、图片、公式成了什么
 * （src/shared/rich-notes.mjs，提示多留一会儿）；等的时候焦点离开了工作台（浏览器不让写），说换到了别处；浏览器写不了带格式的，只写文字并说明。
 * 提示放在那一栏的下方（pane）。
 */
export function copyPageRich(slug: string) {
  const page = bindFocused();
  const beside = paneBeside(shown => shown.kind === 'document' && shown.slug === slug);
  const pane = page.pane;
  let failed: Error | null = null;
  let body: { html: string; text: string; notes?: Record<string, unknown> } | null = null;
  const slow = window.setTimeout(() => toast(t('正在准备富文本…'), { pane, duration: 60000 }), 500);
  const answer = (async () => {
    for (const each of [pane, ...(beside && beside !== pane ? [beside] : [])]) if (!(await savedIn(each, slug))) throw new Error(t('这页还有修改没有保存'));
    body = await pageRich(slug);
    return body;
  })().catch((error: Error) => { failed = error; throw error; });
  const had = document.hasFocus();
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({
      'text/html': answer.then(said => new Blob([said.html], { type: 'text/html' })),
      'text/plain': answer.then(said => new Blob([said.text ?? ''], { type: 'text/plain' })),
    })])
    : answer.then(() => Promise.reject(new Error('no ClipboardItem')));
  written.then(
    () => {
      window.clearTimeout(slow);
      toast(`${t('已复制为富文本')}${richNotesSaid(body?.notes)}`, { pane, duration: 6000 }); // 剪贴板里有什么看不见：减少通知也说
    },
    async (error: Error) => {
      window.clearTimeout(slow);
      if (failed) { toast(t('没有复制：{0}', failed.message), { tone: 'error', duration: 5000, pane }); return; }
      if (had && !document.hasFocus()) { toast(t('没有复制：等待的时候换到了别处，再试一次'), { pane }); return; }
      try {
        await navigator.clipboard.writeText(body?.text ?? '');
        toast(t('只复制了文字：这个浏览器不允许写带格式的内容'), { pane, duration: 6000 });
      } catch {
        toast(t('没有复制：{0}', error.message), { tone: 'error', duration: 5000, pane });
      }
    },
  );
}

/**
 * 复制引用给 Agent（文本页的「更多」，docs/folders.md「Copying a reference」）：打开着的文本页的选区，连同路径、行号和版本，放进剪贴板
 * （文字由页面的命令 copy-ref 拼好：src/shared/line-reference.mjs，src/editor/page/text-view/line-ref.mjs）。和 copyPageContent 一样要在点菜单的
 * 那一刻同步调用，剪贴板当场开始写（ClipboardItem 等页面回话），浏览器才认它是用户的操作。命令发给点菜单时那一栏的那一页（bindFocused：
 * 焦点换去另一栏、页面换了都不会发错地方）。选得太长、碰到被截短的行时页面自己出一张卡片问，写剪贴板和提示都在页面那边，这里什么也不写、不说
 * （写剪贴板的 promise 以 asked 结束）。提示用页面给的那一句（它说了文件和行），页面没回答、没有选区可引用时说原因。
 */
export function copyTextReference(slug: string) {
  const page = bindFocused();
  let failed: Error | null = null;
  let asked = false;
  let said = '';
  const text = (async () => {
    if (page.slug !== slug || !page.alive() || !page.can('copy-ref')) throw new Error(t('页面没有回应，再试一次'));
    const answer = await page.command('copy-ref');
    if (answer.ok && typeof answer.text === 'string') {
      said = typeof answer.said === 'string' ? answer.said : '';
      return answer.text;
    }
    // 要问的（页面出卡片，卡片上的按钮写剪贴板）、还在读取文件（页面自己说了）：这里不写也不说
    if (answer.reason === 'asking' || answer.reason === 'loading') { asked = true; throw new Error(String(answer.reason)); }
    throw new Error(answer.reason === 'missing' ? t('这个视图里没有可以引用的选区') : t('页面没有回应，再试一次'));
  })().catch((error: Error) => { failed = error; throw error; });
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
    : text.then(value => navigator.clipboard.writeText(value));
  written.then(
    () => toast(said || t('已复制引用'), { pane: page.pane }), // 剪贴板里有什么看不见：减少通知也说；在发起的那一栏下方（SV8）
    (error: Error) => { if (!asked) toast(t('没有复制：{0}', (failed ?? error).message), { tone: 'error', duration: 5000, pane: page.pane }); },
  );
}

/**
 * 复制路径（自定义页的 ⋯ 菜单）：它的 page.html 在这台电脑上的完整路径（按系统的写法，Windows 是反斜杠），由服务给出，好直接告诉 Agent 改哪一页。
 * 和复制页面内容一样在点菜单的那一刻开始写剪贴板。提示总会显示（减少通知时也显示：这是读者从菜单里要的结果）。
 * 文件夹里的文档的「复制底稿路径」是 copyFolderPath（路径在侧栏读到的文件夹里，不用问服务器）
 */
export function copyPagePath(slug: string) {
  let failed: Error | null = null;
  const text = api.pagePath(slug).catch((error: Error) => { failed = error; throw error; });
  const written = typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
    : text.then(value => navigator.clipboard.writeText(value));
  written.then(
    () => toast(t('已复制路径')),
    (error: Error) => toast(t('没有复制：{0}', (failed ?? error).message), { tone: 'error', duration: 5000 }),
  );
}

/** 侧栏里能换图标的条目：文件夹里的文档（条目 ~<文件夹 id>/<文件 id>）、自定义页 */
type IconTarget = { kind: 'document' | 'page'; slug: string };

/**
 * 侧栏里换图标（条目的图标，点它打开的图标选择器选好的；icon 为 null 是「移除」）。打开着的文档交给它的页面（set-icon：它自己的一步，
 * 能撤销，提示条上说 Ctrl+Z 撤销，自动保存写回）；别的文档由它的文件夹的运行时写（POST icon，按条目的前缀发给那个文件夹）；
 * 自定义页写它的 page.json（POST icon，kind page）。侧栏先显示新图标，失败了按服务器重新读取。
 */
export async function changeIcon({ kind, slug }: IconTarget, icon: string | null) {
  if (kind === 'page') {
    if ((pageOf(slug)?.icon ?? null) === icon) return;
    workspaceStore.set(s => ({ ...s, pages: s.pages.map(page => (page.slug === slug ? { ...page, icon } : page)) }));
    try { await api.setPageIcon(slug, icon); } catch (error) { fail(error); }
    await refreshWorkspace();
    return;
  }
  const report = workspaceStore.get().reports[slug];
  if (!report) return;
  // 显示着它的那一栏（焦点栏、分屏的另一栏都算，能换图标的那一栏在前，SV8）：交给那一页；命令绑定在那一页上（等它回答时它换了页面，不发给新页面）
  const showing = panesShown().filter(each => paneState(each).slug === slug && paneState(each).connected);
  const pane = showing.find(each => can('set-icon', paneState(each))) ?? showing[0] ?? null;
  const session = pane ? paneState(pane) : sessionStore.get();
  const open = kind === 'document' && pane !== null;
  if ((open && session.icon !== undefined ? session.icon : report.icon ?? null) === icon) return;
  workspaceStore.set(s => ({ ...s, reports: { ...s.reports, [slug]: { ...s.reports[slug], icon: icon ?? undefined } } }));
  if (open && can('set-icon', session)) {
    const answer = await bindPane(pane).command('set-icon', { icon });
    if (answer.ok) return;
    toast(answer.reason === 'no-title' ? t('这份文档没有标题，放不下图标') : t('图标没有换成'), { pane });
    void refreshWorkspace();
    return;
  }
  try { await api.setIcon(slug, icon); } catch (error) { fail(error); }
  await refreshWorkspace();
}

/* ---------------- 路径 ---------------- */

/** 剪贴板里写一段文字，写好了说 done；写不进去说原因（在点菜单的那一刻同步开始写，浏览器才认它是读者的操作） */
function copyText(text: string, done: string) {
  navigator.clipboard.writeText(text).then(() => toast(done), (error: Error) => toast(t('没有复制：{0}', error.message), { tone: 'error', duration: 5000 }));
}

/** 在文件夹中显示：一个自定义页的（page，pages/<slug>/）、写作偏好的（preference）、文件夹里的一处（folder，path）或预览说读不了的一个文件夹（preview，path），用系统的文件管理器打开 */
export async function revealFolder(target: { page?: string; preference?: string; folder?: string; preview?: string; path?: string; inside?: true }) {
  try {
    const answer = await api.reveal(target);
    if (!answer.opened) toast(api.notRevealed(answer), { duration: 5000 });
  } catch (error) { fail(error); }
}

/**
 * 添加文件夹…（FolderForm.tsx 按了「添加」）：登记路径指的文件夹（POST folder-add：登记表和它的状态在 Gallery 的数据目录里，文件夹里什么都不放），
 * 它的栏放在 after 那一栏的下一个位置（撤销移除时；没有就排在最后）；已经添加过的只定位过去。读完列表，那一栏打开、滚到看得见。服务器拒绝的返回它的话和原因（卡片里说），成功返回 null。
 * added：登记好了、重新读列表之前（addLooseFolder 在这时把地址换过去）
 */
export async function addLocalFolder(path: string, after: string | null, added?: (made: { id: string }) => void): Promise<{ message: string; reason?: string } | null> {
  let made: { id: string; column: string; existing: boolean };
  try {
    made = await api.addFolder(path, after);
  } catch (error) {
    return { message: (error as Error).message || t('操作失败'), reason: (error as { reason?: string }).reason };
  }
  added?.(made);
  await refreshWorkspace();
  openSection(made.column);
  document.querySelector(`.sec-head[data-column="${CSS.escape(made.column)}"]`)?.scrollIntoView({ block: 'nearest' });
  if (made.existing) toast(t('这个文件夹已经在侧边栏里了'), { routine: true });
  return null;
}

/**
 * 改标题：标题是报告正文的一部分，交给报告页的编辑器处理（撤销、草稿、保存、同步 report.json 都走它自己的流程）。
 * 工作台只负责打开报告并请它把标题选中。
 */
export async function editReportTitle(slug: string, { quiet = false } = {}) {
  if (currentDocument() !== slug && !(await openReport(slug, { fresh: true }))) return; // 标题在开头：不回到上次离开的地方再跳上去
  // 打开着它的那一栏（SV8：等它连上的时候读者点进了另一栏，改的还是这一篇的标题）
  const pane = focusedPane();
  const ready = await waitForPane(pane, s => s.slug === slug && s.connected, 8000);
  if (!ready) {
    if (!quiet) toast(t('文档还没有打开，请稍后再试'), { pane });
    return;
  }
  const answer = await bindPane(pane).command('edit-title');
  if (answer.ok || quiet) return;
  toast(answer.reason === 'no-title' ? t('这份文档没有标题') : t('没有进入改标题'), { pane });
}

// 刚选、还在写进 doc.json 的字体与布局（按文档）：写完之前以它为准，接着点的下一项从它算起（报告页上报的那份这时可能还没跟上）
const pendingLooks = new Map<string, { look: DocLook }>();

/** 这份文档现在的字体与布局：刚选还在写的，打开着的文档页上报的（它 <html> 上的），否则侧栏读到的（它显示的：读者自己的盖在文档版式和全局默认上） */
export function currentLook(slug: string): DocLook {
  const pending = pendingLooks.get(slug);
  if (pending) return pending.look;
  // 显示着它的那一栏的页面上报的（焦点栏在前；分屏时另一栏显示着它也算，SV8）
  const session = paneState(paneShowing(slug) ?? focusedPane());
  if (session.slug === slug && session.connected && session.look) return session.look;
  return workspaceStore.get().reports[slug]?.look ?? {};
}

let lookWrites: Promise<unknown> = Promise.resolve();

/**
 * 字体与布局（顶栏「更多」的子菜单）：明确选择一项（系统默认也是自己的选择）。打开着的文档页马上换上
 * （会话命令 look：页面不重新载入，排版按新的重新量），菜单里也马上标出；再由它的文件夹的运行时写下（POST look，一次一个，
 * 按点的顺序）。写不进去就换回原来的，并说原因。没有撤销步骤：换回去也是在这里再点一次。
 * follow：宽表格、宽多维表格这两个开关是整页的，点了就让页面里每个表格（多维表格）都跟着它：页面把各个块自己的设置
 * （块菜单里的同名开关写的 data-doc-wide）去掉，是页面里的一步撤销（会话命令 look 的 follow）。
 */
export function chooseLook(slug: string, key: keyof DocLook, value: string, follow = false) {
  const owner = draftParts(slug); // 文件夹里的文档：发给它的文件夹的运行时
  if (!owner) return;
  const before = lookOf(currentLook(slug)) as DocLook;
  const next = lookOf({ ...before, [key]: value }) as DocLook;
  const show = (look: DocLook, kinds: string[] = []) => {
    workspaceStore.set(s => (s.reports[slug] ? { ...s, reports: { ...s.reports, [slug]: { ...s.reports[slug], look } } } : s));
    // 显示着它的每一栏的页面马上换上（焦点栏、分屏的另一栏都是：写不进去换回原来的时候，读者可能已经点进了另一栏，SV8）
    for (const pane of panesShown()) {
      const session = paneState(pane);
      if (session.slug === slug && can('look', session)) void bindPane(pane).command('look', kinds.length > 0 ? { look, follow: kinds } : { look });
    }
  };
  const mine = { look: next };
  pendingLooks.set(slug, mine);
  show(next, follow ? [key] : []);
  lookWrites = lookWrites.then(() => api.setLookDraft(owner.ws, owner.slug, key, value)).then(
    (report) => {
      if (pendingLooks.get(slug) === mine) {
        pendingLooks.delete(slug);
        workspaceStore.set(s => (s.reports[slug] ? { ...s, reports: { ...s.reports, [slug]: { ...s.reports[slug], look: report.look } } } : s));
      }
    },
    (error: Error) => {
      if (pendingLooks.get(slug) === mine) {
        pendingLooks.delete(slug);
        show(before);
      }
      toast(t('字体与布局没有保存：{0}', error.message), { tone: 'error', duration: 5000 });
    },
  );
}

/** Set one default shared by all storage directories; retain individual document overrides. */
export function setGlobalLook(slug: string) {
  const owner = draftParts(slug);
  if (!owner) return;
  lookWrites = lookWrites.then(async () => {
    await api.setGlobalLookDraft(owner.ws, owner.slug);
    await refreshWorkspace();
    toast(t('已设置为全局默认'), { routine: true });
  }).catch((error: Error) => toast(t('全局默认设置失败：{0}', error.message), { tone: 'error', duration: 5000 }));
}

/* ---------------- 本地文件夹的文件操作（阶段 P4b：侧栏行菜单、栏菜单；docs/folders.md「Files and folders」） ---------------- */

/** 本地文件夹里一个相对路径在这台电脑上的完整路径（按系统的写法：根路径里有反斜杠就用反斜杠） */
export function folderPathOf(id: string, relative: string) {
  // 单独查看的一个文件（预览授权，媒体查看 P7）：只有它自己的路径
  if (isPreviewGrantId(id)) return workspaceStore.get().previews?.find(grant => grant.id === id)?.file ?? null;
  const root = workspaceStore.get().folders[id]?.root;
  return root ? pathUnder(root, relative) : null;
}
/** 文件夹 root（完整路径）里的一个相对路径的完整路径 */
export function pathUnder(root: string, relative: string) {
  const sep = root.includes('\\') ? '\\' : '/';
  return relative ? [root.replace(/[\\/]+$/, ''), ...relative.split('/')].join(sep) : root;
}

/**
 * 复制路径（本地文件夹的一行或一栏）：那个文件或文件夹在电脑上的完整路径，好直接告诉 Agent；列表里就有，不用问服务器。
 * 提示跟着菜单的字（5a-K）：`done` 是菜单那一项说的（顶栏「复制底稿路径」的是「已复制底稿路径」，栏菜单「复制本地路径」的是「已复制本地路径」），
 * 不给就是「已复制路径」（侧栏行菜单的「复制路径」）
 */
export function copyFolderPath(id: string, relative: string, done = t('已复制路径')) {
  const full = folderPathOf(id, relative);
  if (!full) { toast(t('找不到这个本地文件夹')); return; }
  copyText(full, done);
}

/** 复制相对路径（顶栏「更多」，A8）：文件在它所在文件夹里的相对路径（/ 分隔），写进链接或告诉 Agent；列表里就有，不用问服务器 */
export function copyRelativePath(relative: string) {
  copyText(relative, t('已复制相对路径'));
}

/**
 * 复制给 Agent 的话（本地文件夹里的旧版 Gallery 文档：doc.html 加 doc.json 的文件夹，2b）：迁移只由 Agent 做（定稿 9.7），这里复制一句交给它的话，
 * 带上那个文件夹在电脑上的完整路径；和文档页顶上那一条里的按钮复制的是同一句（src/editor/page/folder-page.mjs）
 */
export function copyMigrationAsk(id: string, relative: string) {
  const full = folderPathOf(id, relative);
  if (!full) { toast(t('找不到这个本地文件夹')); return; }
  copyText(t('用 gallery migrate 把「{0}」迁移成单个 .html，先给我看计划。', full), t('已复制，交给 Agent 就行'));
}

/**
 * 复制给 Agent 的话（「添加文件夹…」和迁移的小卡片，阶段 3c）：一个旧版 Gallery 的文件夹（旧版工作区，或里面有旧版文档），
 * 迁移只由 Agent 做（定稿 9.7），带上它在电脑上的完整路径
 */
export function copyMigrationText(root: string) {
  copyText(t('用 gallery migrate 把「{0}」里的旧版 Gallery 文档迁移成新格式，先给我看计划。', root), t('已复制，交给 Agent 就行'));
}

/** 单独打开的文件（2b）：复制它在电脑上的完整路径 */
export function copyLoosePath(file: string) { copyText(file, t('已复制路径')); }

/**
 * 单独打开的文件（2b）：「添加所在的文件夹」把它所在的文件夹加进侧栏（和「添加文件夹…」一样，也是 gallery folder add 做的事）；
 * 加进来以后它就是那个文件夹里的一篇（服务器把它的登记连同历史、批注一起带过去），不再单独列出。
 * 开着的正是那里单独打开的一篇时（FA4：底部提示条上的按钮和顶栏「···」里的一项，features/report/DocNotice.tsx；侧栏那一行的菜单也一样）：先请页面交出还在等的修改
 * （它的运行时加进来时关掉），地址换成文件夹里同一篇的（同一个文件 id，链接一样：navigation.ts moveAddress），列表读完时打开的就是它，不换成别的一篇。
 * 列表在回答之前就变了（服务器的事件流先到，工作台已经换到了别的一篇）时，加完再单独读这一篇、打开它
 */
export async function addLooseFolder(root: string) {
  const loose = Object.entries(workspaceStore.get().folders).filter(([, folder]) => folder.loose && folder.root === root).map(([id]) => id);
  const open = currentEntry();
  const from = open ? loose.find(id => open.startsWith(`~${id}/`)) : undefined;
  if (from) await leaveReport();
  // 分屏的另一栏显示着那里单独打开的一篇时，它的字也先交出（它的标签跟着文件走：state/tabFiles.ts）
  await leaveBeside(shown => shown.kind === 'document' && loose.some(id => shown.slug.startsWith(`~${id}/`)));
  const into: { id?: string; moved?: string | null } = {};
  const failed = await addLocalFolder(root, null, from ? made => { into.id = made.id; into.moved = moveAddress(from, made.id); } : undefined);
  if (failed) { toast(failed.message, { tone: 'error', duration: 5000 }); return; }
  const to = into.id;
  if (!open || !to) return;
  const file = open.slice(open.indexOf('/') + 1);
  const slug = `~${to}/${file}`;
  // 地址还是换过去的那个（moveAddress）：打开它的是 navigation.ts ensureCurrent，不再开第二次；换成了别的一篇（那个文件夹里的第一篇也算）才单独打开
  if (currentEntry() === slug || (into.moved && location.hash === into.moved)) return;
  try {
    learnFolderDocs(to, null, [await api.folderDoc(to, file)]);
  } catch { return; }
  if (currentEntry() !== slug) await openReport(slug, { push: false, skipGuard: true });
}

/** 单独打开的文件（2b）从侧边栏移除：开着它时先存好还在等的修改；文件不动，再用 gallery open 打开又会出现 */
export async function forgetLooseFile(id: string) {
  if (currentEntry()?.startsWith(`~${id}/`)) await leaveReport();
  await leaveBeside(shown => shown.kind === 'document' && shown.slug.startsWith(`~${id}/`));
  const name = workspaceStore.get().folders[id]?.name ?? '';
  try {
    await api.forgetLoose(id);
  } catch (error) { fail(error); return; }
  await refreshWorkspace();
  toast(t('已从侧边栏移除「{0}」，文件没动', name), { routine: true });
}

/**
 * 侧栏「临时文件」（0.5.2，排查记录 3.3）：hidden 隐藏或显示整栏（标题一起），limit 设上限（调小时服务器只留最近打开的那几个）。
 * 都只改那份最近列表（src/shared/recent-files.mjs），不忘掉文件的登记、历史、批注，开着的标签页照旧
 */
export async function setTempFiles(change: { limit?: number; hidden?: boolean }) {
  try {
    await api.setRecentFiles(change);
  } catch (error) { fail(error); return; }
  await refreshWorkspace();
  if (change.hidden === true) toast(t('已隐藏临时文件：在侧栏空白处右键，选「显示临时文件」就能再显示'), { routine: true });
}

/** 打开本地文件夹（一栏，或侧栏里文件夹那一行）：系统的文件管理器打开到这个文件夹里面，里面的东西直接看得到 */
export const openFolderPath = (id: string, relative: string) => revealFolder({ folder: id, path: relative, inside: true });

/** 在文件夹中显示（本地文件夹里的一个文件）：系统的文件管理器打开它所在的文件夹并选中它 */
export const revealFolderPath = (id: string, relative: string) => (isPreviewGrantId(id) ? revealGrant(id) : revealFolder({ folder: id, path: relative }));

/* ---------------- 单独查看的文件（预览授权，媒体查看 P7，docs/folders.md「A file looked at by itself」） ---------------- */

/** 单独查看的一个文件：在文件夹中显示（服务器先确认它还是授权时的那一个文件） */
export async function revealGrant(id: string) {
  try {
    const answer = await api.grantAction(id, 'reveal');
    if (!answer.opened) toast(api.notRevealed(answer), { duration: 5000 });
  } catch (error) { fail(error); }
}

/** 单独查看的一个文件从侧边栏移除：只是不再列它、不再能从 Gallery 读它，文件不动，再打开它又会出现 */
export async function forgetGrantFile(id: string) {
  const name = workspaceStore.get().previews?.find(grant => grant.id === id)?.name ?? '';
  try {
    await api.forgetGrant(id);
  } catch (error) { fail(error); return; }
  await refreshWorkspace();
  toast(t('已从侧边栏移除「{0}」，文件没动', name), { routine: true });
}

/**
 * 「在外部编辑器中打开」的提示：格式登记表里 open.external 是 configured 的（代码文件，LaTeX 的宏包、文档类这类：系统或 TeX 会运行的那种）只交给 external-editor.json 里的程序，
 * 别的格式没设置就用系统自己的程序（docs/folders.md「Open in an external editor」）；LaTeX 的 .tex、.ltx、.bib 是行的 open.system 列出的，按文件名 `name` 认（externalOf）
 */
export const externalEditorTip = (format?: string, name = '') => {
  const row = formatById(format ?? '');
  return row && externalOf(row, name) === 'configured' ? t('只交给 external-editor.json 里的程序，不交给系统的默认程序') : t('用 external-editor.json 里的程序，没有就用系统的默认程序');
};

/**
 * 在外部编辑器中打开（本地文件夹里的一个文件，侧栏行菜单和顶栏「更多」）：服务器按 Gallery 数据目录里 external-editor.json（用户自己写的，Gallery 只读不写）说的程序去开，
 * 没设置就用系统自己的程序（docs/folders.md「Open in an external editor」）；请求里只有文件夹 id 和路径，没有程序和参数。
 * 没打开时提示一行原因，带「复制路径」
 */
export async function openInExternalEditor(id: string, relative: string) {
  try {
    const answer = await api.openExternalEditor({ folder: id, path: relative });
    if (!answer.opened) { const why = told(answer); toast(why ? t('没有用外部编辑器打开：{0}', why) : t('没有用外部编辑器打开'), { duration: 6000, action: t('复制路径'), onAction: () => copyFolderPath(id, relative) }); }
  } catch (error) { fail(error); }
}

/** 一个文件夹改了名：侧栏里它和它下面展开着的几层跟着新名字（state/tree.ts 的键 <fp id>:<相对路径>），读过的几层也换成新路径再读 */
function followFolderRename(id: string, from: string, to: string) {
  followFolderKeys(id, from, to);
}
/** 那一栏读过的几层都重新读（服务器也会说 folder <id>，这里先读，不用等） */
const reloadLevels = (id: string) => { for (const dir of Object.keys(foldersStore.get().levels[id] ?? {})) void loadLevel(id, dir, true); reloadEntries(id); };

/**
 * 重命名（本地文件夹里一篇文档或一个文件夹，侧栏那一行上的改名框）：真的改文件名（只改大小写也行；文档没写扩展名时用原来的）。
 * 项目里别的 .md 有链接指向它（或指向改名的文件夹里的文档）时，服务器先不改，问一句「有 N 篇文档引用了它，要一并更新链接吗？」
 * （一并更新 / 只改名；Esc 什么都不改）；没人引用就直接改。文档的 id 不变：打开着的标签页、历史版本、审阅、图标都跟着它。
 * 文档改了后缀（用户 2026-12-16：“重命名的时候是可以修改后缀的……如果修改后是支持转换的格式，那就一起转换了”；docs/folders.md「A rename that converts」，
 * shared/conversions.mjs renamePlan）：改成的后缀是它「转换为 ›」能转的格式的，就照转换为 › 那条路转（convertFolderDoc，转换出的文件用打的新名字，
 * 会丢东西的先问同一个对话框，提示带撤销，撤销回原文件原名字）；同一种格式的另一种写法（.markdown、.yml、.htm）照常改名；
 * Gallery 认识、但转不过去的（.pdf、图片、Markdown 的 .csv、JSONL 的 .tsv、普通网页的 .md），后缀留原来的，名字照改，提示一句为什么；
 * 读着像名字一部分的点（不认识的后缀 Project.Alpha、ASP.NET，代码和 LaTeX 的后缀 Node.js、v1.2、日期）照旧当名字的一部分，后面接原来的扩展名，不提示
 * （tree-menus 的评审 2026-12-16：Node.js 原来被砍成 Node.md）。改名转换也先问引用（和普通改名同一句），图标、字体与布局跟到新文件上
 */
export async function renameFolderEntry(id: string, target: { doc?: string; dir?: string }, name: string, current: string) {
  let typed = name.trim();
  if (!typed || typed === current) return;
  if (target.doc) {
    const entry = `~${id}/${target.doc}`;
    const format = workspaceStore.get().reports[entry]?.format ?? formatOf(current)?.id;
    const plan = renamePlan(format, current, typed);
    if (plan.kind === 'convert') { await convertFolderDoc(id, target.doc, plan.to as ConvertFormat, current, { as: plan.name }); return; }
    if (plan.kind === 'kept') {
      const said = plan.targets.length ? t('「{0}」不能转换成 {1}，只能转换成 {2}；扩展名没改', current, plan.extension, plan.targets.join(t('、'))) : t('「{0}」不能转换成 {1}，扩展名没改', current, plan.extension);
      toast(said, { duration: 6000 });
      if (plan.name === current) return;
      typed = plan.name;
    }
  }
  let answer: api.FolderRenamed;
  let pages = 0; // 问的时候说过的网页（askLinks.ts：Gallery 不改它们，一并更新以后它们在 missed 里，不算没更新成）
  let folder: 'with' | 'without' | undefined; // 子页面的文件夹里混着别的文件时读者的回答（askMixed，docs/folders.md「Subpages」）
  try {
    answer = await whileReading(api.folderRename(id, target, typed));
    if (answer.ask === 'mixed') {
      const chosen = await askMixed(answer);
      if (!chosen) return;
      folder = chosen;
      answer = await api.folderRename(id, target, typed, undefined, folder);
    }
    if (answer.ask) {
      const choice = await askLinks(answer, 'rename');
      if (!choice) return;
      pages = choice === 'update' ? answer.pages ?? 0 : 0;
      answer = await api.folderRename(id, target, typed, choice, folder);
    }
  } catch (error) { fail(error); return; }
  if (!answer.renamed) return;
  if (answer.doc) learnFolderDocs(id, null, [answer.doc]);
  if (target.dir && answer.dir) followFolderRename(id, target.dir, answer.dir);
  // 页面和它的子页面文件夹一起改了名：展开着的那个文件夹跟着换键
  if (answer.folder && typeof answer.folder === 'object') followFolderRename(id, answer.folder.from, answer.folder.to);
  reloadLevels(id);
  // Obsidian 库里属性的链接留着没改的（ob-relink，askLinks.ts）：提示下面一句，点名是哪几篇
  const below = [propsLeftSaid(answer.propsLeft), linksUnseenSaid(answer)].filter(Boolean).join(t('；'));
  const detail = below ? { detail: below, duration: 9000 } : null;
  if (missedBesidesPages(answer.missed, pages)) toast(t('已改名；{0} 篇文档里的链接没有更新成：{1}', answer.missed!.length, answer.missed!.join(t('、'))), detail ?? { duration: 6000 });
  else if (answer.updated) toast(t('已改名，更新了 {0} 篇文档里的链接', answer.updated), detail ?? { routine: true });
  else if (detail) toast(t('已改名'), detail);
}

/**
 * 本地文件夹里一个文件夹的图标（点那一行的文件夹图标，用户 2026-12-06：文件夹也支持设置图标）：侧栏先换上，再存到 Gallery 的数据目录
 * （meta.json 的 dirs，按它的相对路径；改名、移动、外部改名时跟着它走），不写进用户的文件夹；icon 为 null 是去掉
 */
export async function changeFolderIcon(id: string, dir: string, icon: string | null) {
  setFolderIcon(id, dir, icon);
  try {
    await api.folderDirIcon(id, dir, icon);
  } catch (error) {
    fail(error);
    reloadLevels(id);
  }
}

/* ---------------- 本地文件夹的拖动（阶段 P6，docs/folders.md「Dragging」；侧栏的拖动在 useTreeDnd.ts） ---------------- */

/**
 * 同一个文件夹里上下拖：只改显示顺序，存到 Gallery 的数据目录（order.json），文件一个不动。0.5.2 文件树 ⑤ 起发锚点 move（body：挪哪几行、挪到哪一行的前后或最前最后，
 * api.folderOrderMove），不再发整层的新顺序。local：那一层读全了（没分页）时按新顺序先在侧栏里画（全部文档 id、子文件夹名字，和原来一样，不出提示）；
 * 分页读着的大文件夹不先画，服务器存好以后读回来，左下角「已调整顺序 · 撤销」（撤销发答复里的 undo）。那一层这时已经变了（409）说服务器的话，再读一次
 */
export async function orderFolderRows(id: string, dir: string, body: api.OrderBody, local?: { docs?: string[]; folders?: string[] }) {
  const level = foldersStore.get().levels[id]?.[dir];
  const paged = Boolean(level && level !== 'loading' && !('error' in level) && level.pages);
  if (local && !paged) reorderLevel(id, dir, local);
  try {
    const answer = await api.folderOrderMove(id, dir, body);
    if (paged) toast(t('已调整顺序'), { action: t('撤销'), onAction: () => void undoOrder(id, answer.undo) });
  } catch (error) {
    fail(error);
    void loadLevel(id, dir, true);
  }
}
/** 撤销一次调整顺序：把答复里的 undo 原样发回去（又变了的说服务器的话，再读一次） */
async function undoOrder(id: string, undo: api.OrderBody & { dir: string }) {
  const { dir, ...body } = undo;
  try {
    await api.folderOrderMove(id, dir, body as api.OrderBody);
  } catch (error) {
    fail(error);
    void loadLevel(id, dir, true);
  }
}

/** 落进的文件夹在提示里的叫法：它自己的名字（根目录是这一栏的名字），后面一个 / */
const folderWord = (id: string, dir: string) => `${dir ? dir.slice(dir.lastIndexOf('/') + 1) : workspaceStore.get().folders[id]?.name ?? ''}/`;
/**
 * 落进的文件夹是一页的同名文件夹（子页面，S3）时那一页的名字（不带扩展名，和侧栏那一行、拖动时影子下面那一行一样）：提示说「已成为「方案」的子页面」，
 * 不说一个侧栏里看不见的「方案/」（sub-tree 的检查）。under：那一页的文件 id（拖到它中间时，文件夹可能是这次才建的）；不是时 null
 */
function pageWord(id: string, dir: string, under?: string): string | null {
  if (!dir && under === undefined) return null;
  for (const level of Object.values(foldersStore.get().levels[id] ?? {})) {
    if (!level || level === 'loading' || 'error' in level) continue;
    const doc = level.documents.find(each => (under !== undefined ? each.id === under : each.kids?.dir === dir));
    if (doc) return pageStem(doc.name, doc.format) ?? doc.name;
  }
  return null;
}

/**
 * 拖到别的文件夹：真的移动文件（文件夹连同里面的一切）。这篇（文件夹里的每一篇）自己用的相对路径服务器按新位置重算，图不裂；
 * 项目里别的 .md 有链接指向它时，服务器先不动，问一句「有 N 篇文档引用了它，要一并更新链接吗？」（一并更新 / 只移动文件；Esc 什么都不动），
 * 没人引用就直接移。place：落在两行之间时那一层的新顺序。移完左下角 5 秒的「已移至 归档/ · 撤销」；文档的 id 不变，打开着的标签页跟着它。
 * 页面带着它的子页面文件夹一起移（docs/folders.md「Subpages」）：文件夹里混着别的文件时先问（askMixed）；展开着的那个文件夹跟着换键
 */
/**
 * under（拖到一页那一行的中间，S3）：成为那一页的子页面：移进它的同名文件夹（to 是那个文件夹的路径；还没有时服务器先建，撤销时连它一起拿掉），排在最后。
 * 落进一页的同名文件夹的（under，或落在展开着的那一页的下沿、它的子页面之间）提示说「已成为「方案」的子页面 · 撤销」，和拖动时影子下面那一行一样（pageWord）
 */
export async function moveFolderEntry(id: string, target: { doc?: string; dir?: string }, to: string, place?: { docs?: string[]; folders?: string[] }, under?: string, anchor?: Omit<api.OrderMove, 'move'>) {
  let answer: api.FolderMoved;
  let pages = 0; // 问的时候说过的网页（askLinks.ts）
  let folder: 'with' | 'without' | undefined;
  try {
    answer = await whileReading(api.folderMove(id, target, to, { place, under }));
    if (answer.ask === 'mixed') {
      const chosen = await askMixed(answer, 'move');
      if (!chosen) return;
      folder = chosen;
      answer = await api.folderMove(id, target, to, { place, folder, under });
    }
    if (answer.ask) {
      const choice = await askLinks(answer, 'move');
      if (!choice) return;
      pages = choice === 'update' ? answer.pages ?? 0 : 0;
      answer = await api.folderMove(id, target, to, { links: choice, place, folder, under });
    }
  } catch (error) { fail(error); return; }
  if (under && answer.to) to = parentDir(answer.to); // 那个文件夹实际的路径（服务器建的，名字照那一页）
  if (!answer.moved || !answer.undo) return;
  const page = pageWord(id, to, under); // 成了一页的子页面（拖到它中间，或落进它展开着的子页面之间）：提示说那一页
  learnFolderDocs(id, null, answer.docs ?? []);
  if (target.dir && answer.from && answer.to) followFolderRename(id, answer.from, answer.to);
  // 落进的那一层分页读着（0.5.2 文件树 ⑤，没有整层的 place）：移好以后再按锚点挪到落下的地方（移动的撤销把文件移回去，顺序里留下的那一条不碍事）
  const moved = target.doc ? `doc:${target.doc}` : answer.to ? `dir:${answer.to}` : null;
  if (anchor && moved) void api.folderOrderMove(id, to, { move: [moved], ...anchor }).catch(() => {});
  if (answer.folder && typeof answer.folder === 'object') followFolderRename(id, answer.folder.from, answer.folder.to);
  revealFolderDoc(id, to);
  reloadLevels(id);
  const undo = answer.undo;
  const missed = missedBesidesPages(answer.missed, pages);
  const said = page !== null
    ? (missed ? t('已成为「{0}」的子页面；{1} 篇文档里的链接没能更新', page, missed) : t('已成为「{0}」的子页面', page))
    : missed ? t('已移至 {0}；{1} 篇文档里的链接没能更新', folderWord(id, to), missed) : t('已移至 {0}', folderWord(id, to));
  // 没能更新的是哪几篇（改名的提示里也点名）；属性里的链接留着没改的（ob-relink），文件夹还在读
  const props = [missed ? answer.missed!.join(t('、')) : '', propsLeftSaid(answer.propsLeft), linksUnseenSaid(answer)].filter(Boolean).join(t('；'));
  toast(said, { action: t('撤销'), duration: props ? 9000 : 5000, ...(props ? { detail: props } : {}), onAction: () => void undoFolderMove(id, undo, target) });
}

/**
 * 拖到另一个本地文件夹（3p，docs/folders.md「The lifecycle」：文件夹栏里拖动就是移动磁盘文件，徽标写「移动文件」）：服务器把文件（文件夹连同里面的一切）
 * 移过去，它用到的图片和附件复制到新位置旁边的 assets/，文档的 id、历史版本、批注、图标跟着走。它自己的链接（指向旧文件夹、新文件夹的页面）服务器总是照新位置改写，不问；
 * 别的文档里有链接指向它时，和同一个文件夹里移动一样问一句（askLinks：有 N 篇文档引用了它，要一并更新链接吗？只移动文件 / 一并更新，多说一个改前改后的例子），
 * 一并更新写的是跨文件夹的相对路径；只有 Gallery 改不了的（网页、![[ ]] 嵌入、属性、跨盘）时问「取消 / 仍然移动」。
 * 移完左下角提示「已移至 …」（下面一行：复制的附件、转成 Markdown 链接的 [[ ]]、改不了的几类、不能撤销）；打开着的是它时，标签页跟到新地址
 */
export async function moveFolderEntryAcross(from: string, target: { doc?: string; dir?: string }, to: string, into: string) {
  let answer: api.FolderMovedAcross;
  // 打开着的条目先记下来：移动以后它在原文件夹里没了，工作台可能先离开它（读回原文件夹那一层时），再跟到新地址
  const open = currentEntry();
  // 和它的视图（源码、原文）：跟到新地址时照旧是这一种（分屏 SV6 两栏是它的两种视图时，另一栏的跟着标签换键：state/split.ts reconcile）
  const face = navStore.get().current?.face ?? null;
  const where = `${workspaceStore.get().folders[to]?.name ?? ''}${into ? ` › ${into.split('/').join(' › ')}` : ''}`;
  // 打开着的是它（或它在要移的文件夹里）：先让页面把手上的修改存下（和删除一样，leaveReport），再移
  const report = open ? workspaceStore.get().reports[open] : null;
  const moving = Boolean(open && report?.kind === 'folder' && report.workspace === from && (target.doc ? open === `~${from}/${target.doc}` : (report.rel ?? '').startsWith(`${target.dir}/`)));
  if (moving) await leaveReport();
  await leaveBeside(shown => inEntry(shown, from, target)); // 分屏的另一栏显示着它的也是
  let folder: 'with' | 'without' | undefined; // 子页面的文件夹里混着别的文件时读者的回答（askMixed）
  let links: 'update' | 'keep' | undefined; // 别的文档里的链接要不要一并更新（没问过是 undefined）
  try {
    answer = await whileReading(api.folderMoveAcross(from, target, to, into));
    if (answer.ask === 'mixed') {
      const chosen = await askMixed(answer, 'move');
      if (!chosen) return;
      folder = chosen;
      answer = await api.folderMoveAcross(from, target, to, into, undefined, folder);
    }
    if (answer.ask) {
      const choice = await askLinks(answer, 'move', false, { where, wikis: answer.wikis, left: answer.left, sample: answer.sample });
      if (!choice) return;
      links = choice;
      answer = await api.folderMoveAcross(from, target, to, into, choice, folder);
    }
  } catch (error) { fail(error); reloadLevels(from); return; }
  if (!answer.moved) return;
  const docs = answer.docs ?? [];
  learnFolderDocs(to, null, docs);
  revealFolderDoc(to, into);
  // 打开着的是它（或它在移走的文件夹里）：标签页跟到新地址（文档的 id 不变，前缀换成新文件夹的），在读回原文件夹那一层之前
  const moved = open ? docs.find(doc => open === `~${from}/${doc.id}`) : null;
  if (moved) await openReport(`~${to}/${moved.id}`, { skipGuard: true, push: false, face });
  reloadLevels(from);
  reloadLevels(to);
  await refreshWorkspace(); // 收藏里的条目跟着换了前缀（服务器已改 favorites.json）
  // 落进那一栏一页的同名文件夹（拖到它那一行上，S3）：说成了那一页的子页面，和拖动时影子下面那一行一样
  const page = pageWord(to, into);
  // 没能更新的（服务器的 missed）：答了一并更新时网页的名字也在里面，网页在下面「改不了的几类」里另说一句，这里不重复数（和同一个文件夹里一样，missedBesidesPages）
  const missed = missedBesidesPages(answer.missed, links === 'update' ? answer.left?.pages ?? 0 : 0);
  const said = page !== null
    ? (missed ? t('已成为「{0}」的子页面；{1} 篇文档里的链接没能更新', page, missed) : t('已成为「{0}」的子页面', page))
    : missed ? t('已移至 {0}；{1} 篇文档里的链接没能更新', `${where}/`, missed) : t('已移至 {0}', `${where}/`);
  // 跨盘时原件在复制期间被改过、或没删干净（评审 M2；被别的程序占着，或核对以后新写进了原文件夹：只删核对时的那些）：照实说，原件留在原处
  const keptSaid = answer.kept === 'changed' ? t('原来的文件在移动期间被改过，留在了原处，两边各有一份')
    : answer.kept === 'partial' ? (answer.kind === 'doc' ? t('原来的文件正被别的程序占用，没能删掉，留在了原处，两边各有一份') : t('原来的文件夹没能全部删掉：有文件正被别的程序占用，或在移动期间新写了进来，剩下的留在原处'))
    : null;
  const copiedSaid = answer.copied?.length ? t('一起复制了 {0} 个附件到新位置旁边的 assets/', answer.copied.length) : null;
  const after = [...acrossAfterLines(answer, links), acrossUndoSaid(links)].filter((line): line is string => Boolean(line)); // 转成 Markdown 链接的 [[ ]]、改不了的几类、怎么改回来（问过一并更新才说）
  const detail = [keptSaid, copiedSaid, ...after, linksUnseenSaid(answer)].filter(Boolean).join(t('；'));
  toast(said, { duration: keptSaid || after.length > 2 ? 9000 : after.length ? 7000 : 5000, ...(detail ? { detail } : {}), ...(keptSaid ? { tone: 'error' as const } : {}) });
}

/**
 * 撤销一次移动（提示条上的「撤销」）：文件移回原处，这次动过的文件（它自己、更新了链接的那几篇）原样退回；
 * 退回时哪一篇已经又被改过，就留着它现在的内容（只把移动改的链接改回去），提示一句
 */
async function undoFolderMove(id: string, undo: string, target: { doc?: string; dir?: string }) {
  let answer: Awaited<ReturnType<typeof api.folderUnmove>>;
  try {
    answer = await api.folderUnmove(id, undo);
  } catch (error) {
    // 服务器留着这次撤销（文件正被别的程序占用、原来的位置一时被占）：提示条上给「重试」，用同一个撤销再试
    const retry = Boolean((error as { answer?: { retry?: boolean } }).answer?.retry);
    toast((error as Error).message || t('操作失败'), { duration: retry ? 8000 : 5000, ...(retry ? { action: t('重试'), onAction: () => void undoFolderMove(id, undo, target) } : {}) });
    return;
  }
  learnFolderDocs(id, null, answer.docs);
  if (target.dir) followFolderRename(id, answer.from, answer.to);
  if (answer.folder) followFolderRename(id, answer.folder.from, answer.folder.to); // 页面的子页面文件夹跟着回去
  revealFolderDoc(id, answer.to.includes('/') ? answer.to.slice(0, answer.to.lastIndexOf('/')) : '');
  reloadLevels(id);
  if (answer.kept.length) toast(t('已撤销移动；{0} 篇文档在移动以后又改过，保留了现在的内容，只把链接改了回去：{1}', answer.kept.length, answer.kept.join(t('、'))), { duration: 6000 });
  else toast(t('已撤销移动'), { routine: true });
}

/** 新建文件夹（本地文件夹的一行或栏的菜单）：在 dir 里建一个「新建文件夹」（重名加 2、3），展开到它；答它的相对路径（侧栏接着在那一行上改名） */
/** under（一页那一行的 ＋，S3）：建进那一页的同名文件夹 dir（没有时服务器先建：madeDir），那一页所在的那一层也重新读 */
export async function newFolderIn(id: string, dir: string, under?: string): Promise<string | null> {
  try {
    const made = await api.folderMkdir(id, dir, under);
    const into = made.madeDir ?? parentDir(made.dir);
    revealFolderDoc(id, into);
    if (under) void loadLevel(id, parentDir(into), true);
    await loadLevel(id, into, true);
    return made.dir;
  } catch (error) { fail(error); return null; }
}
const parentDir = (relative: string) => (relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '');

/**
 * 页面里新建了一个子页面（子页面 S4：Gallery 文档的页面块打了没有的名字、Markdown 页的「/子页面」；页面本身不动，session/protocol.ts 的 subpage）：
 * entry 是发消息的那一页（~<fp id>/<文件 id>），doc 是新的子页面的文件 id，dir 是它所在的文件夹（这一页的同名文件夹）。
 * 侧栏重读这一页那一层（它的 kids 有了，箭头出来）、展开它（键是那个文件夹的键，revealFolderDoc）、重读那个文件夹（新的那一行），不打开新的
 */
export function revealSubpage(entry: string, doc: string, dir: string) {
  const id = workspaceStore.get().reports[entry]?.workspace;
  if (!id || !dir || !doc) return;
  void loadLevel(id, parentDir(dir), true);
  revealFolderDoc(id, dir);
  void loadFresh(id, dir);
}

/** shown（分屏的另一栏显示着的）是不是文件夹 id 里的 target：那一篇文档，或在那个文件夹（dir）里面的一篇 */
function inEntry(shown: { kind: string; slug: string }, id: string, target: { doc?: string; dir?: string }) {
  if (shown.kind !== 'document') return false;
  if (target.doc) return shown.slug === `~${id}/${target.doc}`;
  const report = workspaceStore.get().reports[shown.slug];
  return report?.kind === 'folder' && report.workspace === id && (report.rel ?? '').startsWith(`${target.dir}/`);
}

/**
 * 本地文档和文件夹按单项大小进入 Gallery 回收区或系统回收站，共用撤销提示。
 */
export async function trashFolderEntry(id: string, target: { doc?: string; dir?: string }, name: string, path = target.dir) {
  // 点了就先从侧栏拿掉这一行（tree-place，用户 2026-12-17 第 36 条：点击放到回收站会有一个明显的延迟；state/folders.ts trashingStore），
  // 不等服务器和系统回收站；没删成（出错、要问、取消）的马上放回来，出错的照旧一条提示说为什么；删成了的等那一栏读过再去掉记号（settleTrashing）
  const hidden = path !== undefined ? [path] : [];
  const mark = hideTrashing(id, hidden);
  const open = currentEntry();
  const report = open ? workspaceStore.get().reports[open] : null;
  const inside = Boolean(open && report?.kind === 'folder' && report.workspace === id && (target.doc ? open === `~${id}/${target.doc}` : (report.rel ?? '').startsWith(`${target.dir}/`)));
  if (inside) await leaveReport();
  // 打开着的是它（或在它里面）：存好以后马上换走（tree-place 检查：不等服务器才换，也不会让侧栏先读到它没了、说「没有找到这个页面」盖掉下面的提示）；
  // 没删成的换回来（还停在换过去的那一篇时）
  const left = inside && open ? leaveForTrash(open) : null;
  const back = () => { showTrashing(id, hidden, mark); left?.(false); };
  await leaveBeside(shown => inEntry(shown, id, target)); // 分屏的另一栏显示着它的也是
  let answer: api.FolderTrashed;
  let folder: 'with' | 'without' | undefined; // 子页面的文件夹里混着别的文件时读者的回答（askMixed，「只删这一页」「一起移到回收站」）
  try {
    answer = await whileReading(api.folderTrash(id, target));
    if ('ask' in answer && answer.ask === 'mixed') {
      const chosen = await askMixed(answer, 'trash');
      if (!chosen) { back(); return; }
      folder = chosen;
      answer = await api.folderTrash(id, target, false, undefined, folder);
    }
    if ('ask' in answer && answer.ask === 'confirm') {
      // 问的时候那一行照旧不画（tree-place 检查：先放回来再拿掉会闪一下）；取消了才放回来
      const choice = await choose({
        title: t('这里用不了系统回收站'),
        // 一个文件夹（A4）：说清是整个文件夹，连同侧栏没列出的文件（「全部文件」以外看不到它们）
        message: `${noBinSaid(answer.reason, name)}${target.dir !== undefined ? t('整个文件夹会一起移过去，连同里面侧栏没列出的文件。') : ''}${t('要移到 Gallery 自己的回收区吗？在 设置 › 回收区 里能恢复。')}`,
        actions: [{ id: 'cancel', label: t('取消') }, { id: 'gallery', label: t('移到回收区'), primary: true, danger: true }],
        cancelId: 'cancel',
      });
      if (choice !== 'gallery') { back(); return; }
      // 带上这次问的 confirm：服务器只把问的那一项移进回收区（问的时候以后那里换成了别的、少了东西，就不动，答 409 说清楚）
      answer = await api.folderTrash(id, target, true, answer.confirm, folder);
    }
  } catch (error) { back(); reloadLevels(id); fail(error); return; }
  if ('ask' in answer) { back(); return; }
  left?.(true);
  // 打开着的是它、还没换走（开着两个以上标签时它的标签留着，TB7）：侧栏读到它没了时不说「没有找到这个页面」盖掉下面的提示和撤销
  if (inside && currentEntry() === open) goneQuietly();
  const refreshed = refreshWorkspace();
  void settleTrashing(id, hidden, refreshed, mark);
  await refreshed;
  const detail = referencesSaid(answer.references);
  // 页面连同它的子页面文件夹（docs/folders.md「Subpages」）：提示里说上有几个子页面，页面说它不带后缀的名字（文件夹的名字，计划第 4.7 节「已移到回收站：方案 和它的 N 个子页面」）
  const pairName = answer.kind === 'folder-page' && answer.subpages ? t('{0} 和它的 {1} 个子页面', answer.dir?.split('/').pop() || name, answer.subpages) : null;
  if (pairName && answer.where === 'system' && !answer.lost) {
    const undo = answer.undo;
    toast(t('已移到系统回收站：{0}', pairName), { detail, duration: detail ? 7000 : 5000, ...(undo ? { action: t('撤销'), onAction: () => void unrecycleFolderEntry(id, undo, name) } : {}) });
    return;
  }
  if (answer.where === 'gallery') {
    const entry = answer.entry;
    // 跨盘时没删干净（交叉检查 S3-1a）：副本整份在回收区，原处剩下的是被别的程序占用或刚改过的文件，照实说
    if (answer.partial) {
      toast(t('「{0}」已移至回收区，但有文件正被别的程序占用或刚被改过，没删干净，留在了原处', name), { detail, action: t('撤销'), tone: 'error', duration: 9000, onAction: () => void restoreFolderTrash(entry.id) });
      return;
    }
    toast(pairName ? t('已移至回收区：{0}', pairName) : t('「{0}」已移至回收区', name), { detail, action: t('撤销'), onAction: () => void restoreFolderTrash(entry.id) });
    return;
  }
  // Gone, and the bin does not show it (the review's H1): said as such, never as one in the bin, no 撤销.
  if (answer.lost) {
    toast(t('「{0}」已删除，但系统回收站里没找到它，可能已被永久删除', name), { detail, tone: 'error', duration: 9000 });
    return;
  }
  const undo = answer.undo;
  toast(t('已把「{0}」移到系统回收站', name), { detail, duration: detail ? 7000 : 5000, ...(undo ? { action: t('撤销'), onAction: () => void unrecycleFolderEntry(id, undo, name) } : {}) });
}

/** 系统回收站收不下它的原因，说成一句（3p，评审 H1：按原因分开说，不一句话套所有原因），后面接「要移到 Gallery 自己的回收区吗？」 */
function noBinSaid(reason: string, name: string) {
  switch (reason) {
    case 'network': return t('「{0}」在网络位置上，那里没有系统回收站，删了就找不回来。', name);
    case 'drive': return t('「{0}」所在的盘（移动硬盘、U 盘、映射的盘符）没有系统回收站，删了就找不回来。', name);
    case 'policy':
    case 'nuke': return t('这台电脑设置了删除时不进回收站，删了就找不回来。');
    case 'size': return t('「{0}」比系统回收站能放的还大，放进去会被直接删掉。', name);
    case 'cloud': return t('「{0}」里有只在云端、没下载到这台电脑的文件，放进回收站可能找不回来。', name);
    case 'long': return t('「{0}」里有路径太长的文件，放进系统回收站会出错。', name);
    case 'refused': return t('系统说「{0}」进不了回收站，删了就找不回来。', name);
    default: return t('Gallery 没法确定系统回收站能收下「{0}」。', name);
  }
}

/** 删除时受影响的引用说成一句小字（没有时 undefined）：「有 2 篇文档链接到它（a.md、b.md）」「它在收藏里」 */
function referencesSaid(references: api.FolderReferences | undefined) {
  if (!references) return undefined;
  const parts: string[] = [];
  if (references.links) parts.push(references.links > references.names.length ? t('有 {0} 篇文档链接到它（{1} 等），这些链接会失效', references.links, references.names.join(t('、'))) : t('有 {0} 篇文档链接到它（{1}），这些链接会失效', references.links, references.names.join(t('、'))));
  if (references.favorites) parts.push(t('它在收藏里'));
  // 合集里的引用（3b）：文件进了回收站，合集里那一行显示缺失，从回收站还原后自动接上
  for (const collection of references.collections ?? []) parts.push(t('合集「{0}」里有 {1} 个引用显示缺失', collection.title || t('未命名合集'), collection.count));
  // 没看全：有篇数的说可能不全；一篇都没数到、文件夹还在读时说可能还有（读完了、有的读不到时不说：每次删除都会冒出来）
  const unread = references.links ? notWholeSaid(references) : references.reading ? t('文件夹还在读取，可能还有文档链接到它') : null;
  if (unread) parts.push(unread);
  const inside = unreadSaid(references);
  if (inside) parts.push(inside);
  return parts.length ? parts.join(t('；')) : undefined;
}

/** 撤销进系统回收站的删除（提示条上的撤销）：从回收站放回原处；原处已经有同名的了、或者回收站里没有了，照实说（可以在系统回收站里自己还原） */
async function unrecycleFolderEntry(id: string, undo: string, name: string) {
  try {
    const back = await api.folderUnrecycle(id, undo);
    await refreshWorkspace();
    if (back.doc) {
      learnFolderDocs(id, null, [back.doc]);
      revealFolderDoc(id, back.doc.dir);
    } else if (back.dir) revealFolderDoc(id, back.dir.includes('/') ? back.dir.slice(0, back.dir.lastIndexOf('/')) : '');
    reloadLevels(id);
    // 页面和它的子页面文件夹里有一样已经不在系统回收站里了：照实说是哪一样没回来
    if (back.parted) toast(back.message || t('已恢复「{0}」', name), { duration: 8000 });
    else toast(t('已恢复「{0}」', name), { routine: true });
  } catch (error) { toast((error as Error).message || t('操作失败'), { duration: 6000 }); }
}

/* ---------------- 转换为 ›（MF-18a，docs/folders.md「Converting」） ---------------- */

/** 「转换为 ›」能转成的几种（服务器的 src/shared/conversions.mjs：文档三种、CSV 和 Excel 工作簿、CSV 和 JSONL、JSON 和 YAML，MF-18b） */
export type ConvertFormat = 'gallery-html' | 'markdown' | 'text' | 'csv' | 'xlsx' | 'jsonl' | 'json' | 'yaml';
/**
 * 显示着文档 entry 的页面先把还在等的修改存进文件（转换为 › 和它的撤销）：焦点栏打开着它的，分屏的另一栏显示着它的（paneBeside）也是，
 * 每一栏的都等它存完（session/guard.ts savedIn：那一栏的页面还没连上时等它一会儿，一直没连上的页面里没有读者打的字）；
 * 哪一栏存不进就答 false（saveReport 说原因），不转。哪一栏都没显示着它，不用存。
 * 另一栏不能只离开（leaveBeside）：离开最多等 1.5 秒、从不拒绝，保存慢过它时原文件照样进回收站，字不在转换出的文件里（SV4 的评审）
 */
export async function savedFirst(entry: string): Promise<boolean> {
  const beside = paneBeside(shown => shown.kind === 'document' && shown.slug === entry);
  const panes: PaneId[] = [...(currentEntry() === entry ? [focusedPane()] : []), ...(beside ? [beside] : [])];
  for (const pane of panes) if (!(await savedIn(pane, entry))) return false;
  return true;
}
/** 工作簿 doc 有改动只留在这个浏览器里、还没写进文件：Excel 开着它、没连上服务时关掉了它的页面，下次打开由那一页写进去（editor/page/sheet-view/kept.mjs） */
function wordsKept(doc: string): boolean {
  try { return Object.keys(localStorage).some(key => key.startsWith(`${SHEET_EDITS_KEPT}${doc}:`)); } catch { return false; }
}
/** 转好以后提示条上的那一句 */
const CONVERTED: Record<ConvertFormat, () => string> = {
  'gallery-html': () => t('已转换为 Gallery 文档'),
  markdown: () => t('已转换为 Markdown'),
  text: () => t('已转换为文本（TXT）'),
  csv: () => t('已转换为表格（CSV）'),
  xlsx: () => t('已转换为 Excel 工作簿'),
  jsonl: () => t('已转换为 JSONL'),
  json: () => t('已转换为 JSON'),
  yaml: () => t('已转换为 YAML'),
};
/** 会丢东西时对话框的标题 */
const LOSSY: Record<ConvertFormat, () => string> = {
  'gallery-html': () => t('转换为 Gallery 文档会丢掉一些内容'),
  markdown: () => t('转换为 Markdown 会丢掉一些内容'),
  text: () => t('转换为文本（TXT）会丢掉一些内容'),
  csv: () => t('转换为表格（CSV）会丢掉一些内容'),
  xlsx: () => t('转换为 Excel 工作簿会丢掉一些内容'),
  jsonl: () => t('转换为 JSONL 会丢掉一些内容'),
  json: () => t('转换为 JSON 会丢掉一些内容'),
  yaml: () => t('转换为 YAML 会丢掉一些内容'),
};

/**
 * 转换为 ›（侧栏文档那一行的「···」和右键、顶栏的「···」）：文件夹里的文档 doc 原地转成 to 格式。打开着的是它（分屏的另一栏显示着它也算）：先把页面上还在等的修改存进文件，
 * 存不进就不转（savedFirst，saveReport 说原因）。无损的直接转；会丢东西的先用对话框列出会丢的东西（「取消」「转换」），同意了才转（带着问的时候文件的版本，
 * 这期间文件又变了就再问一次）。转好了：打开着的换成新文件（侧栏选中跟着走），收藏跟着换，提示「已转换为 …」带「撤销」。
 * as：改名时一起转换（renameFolderEntry），转换出的文件的整个名字（打的新名字；被占了服务器答 409，什么都不做）；不给就是原来的名字换上新格式的扩展名。
 * 改名转换时别的文档有链接指向它：先问和改名同一句「有 N 篇文档引用了它，要一并更新链接吗？」（askLinks；Esc、取消什么都不做），再问会丢的东西；
 * 对话框里说「原名」→「新名」；转好的提示下面一行说链接更新了几篇（或哪些没更新成），原文件有历史版本时说它们留在原文件上、撤销能拿回来。
 * Excel 工作簿转成 CSV：工作簿留在原处（bookConverted），有几个工作表时先问转哪几个（askSheets）
 */
export async function convertFolderDoc(id: string, doc: string, to: ConvertFormat, name: string, { as }: { as?: string } = {}) {
  const entry = `~${id}/${doc}`;
  const open = currentEntry() === entry;
  if (!(await savedFirst(entry))) return;
  // 工作簿没显示着、却有改动留在浏览器里：转出来的 CSV 会缺这几处，请读者先打开它
  if (!open && !paneBeside(shown => shown.kind === 'document' && shown.slug === entry) && wordsKept(doc)) {
    toast(t('「{0}」里有改动还没存进文件。先打开它，等存好以后再转换', name), { duration: 9000, action: t('打开'), onAction: () => void openReport(entry) });
    return;
  }
  let answer: api.FolderConverted;
  let links: 'update' | 'keep' | undefined;
  let pages = 0; // 问的时候说过的网页（askLinks.ts）
  let folder: 'with' | 'without' | undefined; // 改名带着子页面的文件夹、里面混着别的文件时读者的回答（askMixed）
  // 大的要几秒（20 MB 的 CSV 转成工作簿约 6 秒）：过了 0.8 秒还没答，左下角说一句
  const convert = (...asked: Parameters<typeof api.folderConvert>) => whileReading(api.folderConvert(...asked), t('正在转换…'));
  try {
    answer = await convert(id, doc, to, undefined, as);
    if (answer.ask === 'mixed') {
      const chosen = await askMixed(answer);
      if (!chosen) return;
      folder = chosen;
      answer = await convert(id, doc, to, undefined, as, undefined, folder);
    }
    if (answer.ask === true) {
      const choice = await askLinks(answer, 'rename');
      if (!choice) return;
      links = choice;
      pages = choice === 'update' ? answer.pages ?? 0 : 0;
      answer = await convert(id, doc, to, undefined, as, links, folder);
    }
    for (let asked = 0; answer.ask === 'lossy' && asked < 3; asked++) {
      const choice = await choose({
        title: LOSSY[to](),
        message: as ? t('「{0}」改名为「{1}」并转换以后，下面这些不会照原样保留。原文件会移到系统回收站。', name, as) : t('「{0}」转换以后，下面这些不会照原样保留。原文件会移到系统回收站。', name),
        items: answer.losses.map(loss => told(loss) ?? loss.message),
        actions: [{ id: 'convert', label: t('转换'), primary: true }], focus: 'dialog',
        cancelId: 'cancel',
      });
      if (choice !== 'convert') return;
      answer = await convert(id, doc, to, answer.version, as, links, folder);
    }
    if (answer.ask === 'sheets') {
      const sheets = await askSheets(answer.sheets, open ? sessionStore.get().bar?.sheet : undefined);
      if (!sheets) return;
      answer = await convert(id, doc, to, undefined, as, undefined, undefined, sheets);
    }
  } catch (error) { fail(error); reloadLevels(id); return; }
  if (answer.ask) return;
  if (answer.kept) return bookConverted(id, doc, answer, open);
  const made = answer.doc;
  // 改名转换带着子页面的文件夹改了名：展开着的那个文件夹跟着换键
  if (answer.folder) followFolderRename(id, answer.folder.from, answer.folder.to);
  const madeEntry = `~${id}/${made.id}`;
  if (open) goneQuietly();
  followFavorites(new Map([[doc, madeEntry]]));
  learnFolderDocs(id, null, [made]);
  if (open) await openReport(madeEntry, { skipGuard: true, push: false });
  reloadLevels(id);
  void refreshWorkspace();
  const undo = answer.undo;
  const detail = answer.lost ? t('原文件已删除，但系统回收站里没找到它，可能已被永久删除') : undefined;
  // 改名转换（as）：链接更新了几篇、哪些没更新成，原文件的历史版本留在哪里（不是错，提示照常的样子）
  const missed = missedBesidesPages(answer.missed, pages);
  const renamed = as && !detail ? [
    missed ? t('{0} 篇文档里的链接没有更新成：{1}', answer.missed!.length, answer.missed!.join(t('、'))) : answer.updated ? t('更新了 {0} 篇文档里的链接', answer.updated) : '',
    answer.versions ? (undo ? t('原来的历史版本留在原文件上，撤销可以拿回来') : t('原来的历史版本留在原文件上（在系统回收站里）')) : '',
    propsLeftSaid(answer.propsLeft), // 属性里的链接留着没改的（ob-relink），和改名的提示一样
  ].filter(Boolean).join(t('；')) : '';
  toast(CONVERTED[to](), { detail: detail ?? (renamed || undefined), duration: detail ? 9000 : renamed ? 9000 : 7000, ...(detail ? { tone: 'error' as const } : {}), ...(undo ? { action: t('撤销'), onAction: () => void unconvertFolderDoc(id, undo, doc, made.id) } : {}) });
}

/** 工作簿的哪几个工作表转成 CSV：一张勾选的卡片，先勾着正看着的那个（shown；没打开着的是第一个），隐藏的写着「隐藏」。答它们的次序号，取消是 null */
async function askSheets(sheets: api.BookSheet[], shown?: string): Promise<number[] | null> {
  const first = sheets.find(sheet => sheet.name === shown) ?? sheets.find(sheet => !sheet.hidden) ?? sheets[0];
  const { id, checked } = await askChecks({
    title: t('把哪些工作表转换为 CSV？'),
    message: t('每个工作表一个 CSV 文件，工作簿留在原处。'),
    checks: { all: t('全部工作表'), rows: sheets.map(sheet => ({ id: String(sheet.index), label: sheet.name, ...(sheet.hidden ? { note: t('隐藏@sheet') } : {}), on: sheet === first })) },
    actions: [{ id: 'convert', label: t('转换'), primary: true }], focus: 'dialog', // 和会丢东西时的那一个一样
    cancelId: 'cancel',
  });
  return id === 'convert' ? checked.map(Number) : null;
}
/** 工作簿转成了 CSV，自己留在原处：侧栏列出来；打开着的是这个工作簿、只转出一个 CSV 时打开它（后退就回到工作簿），转出几个就留在工作簿上 */
async function bookConverted(id: string, doc: string, answer: Extract<api.FolderConverted, { kept: true }>, open: boolean) {
  const { docs, undo, uncalculated } = answer;
  learnFolderDocs(id, null, docs);
  if (open && docs.length === 1) await openReport(`~${id}/${docs[0].id}`, { skipGuard: true });
  reloadLevels(id);
  void refreshWorkspace();
  toast(docs.length === 1 ? CONVERTED.csv() : t('已转换为 {0} 个 CSV 文件', docs.length), {
    // （和工作簿页底下说的是同一个数：没有结果的公式；转出几个工作表时是它们一共的，那里说的是正看着的那一个）
    detail: !uncalculated ? t('工作簿还在原处') : docs.length === 1 ? t('工作簿还在原处；有 {0} 个公式没有算好的结果，它们的格子在 CSV 里空着', uncalculated) : t('工作簿还在原处；这 {1} 个工作表一共有 {0} 个公式没有算好的结果，它们的格子在 CSV 里空着', uncalculated, docs.length),
    duration: uncalculated ? 9000 : 7000, action: t('撤销'), onAction: () => void unconvertFolderDoc(id, undo, doc, docs[0].id),
  });
}

/**
 * 撤销一次转换（提示条上的撤销；场景也直接调它）：原文件从系统回收站放回原处，转换出的文件删掉，收藏换回去，打开着的换回原文件。转换出的文件打开着
 * （焦点栏，或分屏的另一栏显示着它）：先存下页面上的修改（savedFirst；存下了就是改过了，服务器不撤销、说原因；存不进就不撤）；转换出的文件之后改过、或不在了，照实说（原文件可以在系统回收站里自己还原）。
 * 改名转换带着子页面的文件夹的：文件夹改回原来的名字，展开着的跟着换回去（folder）；改不回去（原来的名字这期间被别的程序占了，folderLeft）照实说它在哪，不当成日常的提示。
 * 工作簿转出的 CSV（kept）：只删没改过的 CSV，改过的留着、说名字；打开着的那个删掉了就回到工作簿
 */
export async function unconvertFolderDoc(id: string, undo: string, original: string, made: string) {
  const madeEntry = `~${id}/${made}`;
  const originalEntry = `~${id}/${original}`;
  const open = currentEntry() === madeEntry;
  if (!(await savedFirst(madeEntry))) return; // 分屏的另一栏显示着转换出的文件也是：它的字先写进去，服务器才知道它改过、不删它
  let back: Awaited<ReturnType<typeof api.folderUnconvert>>;
  try { back = await api.folderUnconvert(id, undo); } catch (error) { toast((error as Error).message || t('操作失败'), { duration: 7000 }); return; }
  if (back.kept) {
    const shown = currentEntry();
    if (shown && back.gone.some(gone => shown === `~${id}/${gone}`)) {
      goneQuietly();
      await openReport(originalEntry, { skipGuard: true, push: false });
    }
    reloadLevels(id);
    void refreshWorkspace();
    toast(t('已撤销转换'), { routine: !back.left.length, ...(back.left.length ? { detail: t('「{0}」转换以后改过，留着没有删', back.left.join(t('、'))), duration: 7000 } : {}) });
    return;
  }
  if (open) goneQuietly();
  if (back.folder) followFolderRename(id, back.folder.from, back.folder.to);
  followFavorites(new Map([[made, originalEntry], [original, originalEntry]]));
  learnFolderDocs(id, null, [back.doc]);
  if (open) await openReport(originalEntry, { skipGuard: true, push: false });
  reloadLevels(id);
  void refreshWorkspace();
  const changed = back.keptAt ? t('转换出的文件刚被改过（例如 Agent 正在写入），留着没有删；原来的名字又被占用了，它在「{0}」', back.keptAt) : t('转换出的文件刚被改过（例如 Agent 正在写入），留着没有删');
  const detail = [
    back.left ? (back.left === 'changed' ? changed : t('转换出的文件没能删掉，请自己删掉它')) : '',
    back.folderLeft ? t('子页面的文件夹没能改回原来的名字，它在「{0}」', back.folderLeft) : '',
  ].filter(Boolean).join(t('；'));
  toast(t('已撤销转换'), { routine: !detail, ...(detail ? { detail, duration: back.folderLeft ? 9000 : 7000 } : {}) });
}

/**
 * 恢复回收区里本地文件夹的一项（回收区的恢复、提示条上的撤销）：放回原来的路径（它所在的文件夹没了就建回来），文档的 id、历史版本、图标都跟着回来。
 * 原来的位置已经有同名的了：问一个新名字（框里先填一个没被占的），在同一个文件夹里换个名字恢复；取消就留在回收区
 */
export async function restoreFolderTrash(entryId: string) {
  let name: string | undefined;
  // 不是文档的普通文件（folder-file）：新名字只选中扩展名前面的部分（不填扩展名时服务器照原来的补上）
  const loose = workspaceStore.get().trash.find(entry => entry.id === entryId)?.kind === 'folder-file';
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const made = await api.restoreFolderEntry(entryId, name);
      await refreshWorkspace();
      const folder = made.entry.folder ?? entryId.slice(1, entryId.indexOf('/'));
      if (made.doc) {
        learnFolderDocs(folder, null, [made.doc]);
        revealFolderDoc(folder, made.doc.dir);
        void loadLevel(folder, made.doc.dir, true);
      } else if (made.dir) {
        const parent = made.dir.includes('/') ? made.dir.slice(0, made.dir.lastIndexOf('/')) : '';
        revealFolderDoc(folder, parent);
        void loadLevel(folder, parent, true);
      } else if (made.file) reloadEntries(folder); // 不是文档的普通文件：只在「全部文件」里列着
      toast(t('已恢复「{0}」', made.doc?.name ?? made.entry.title), { routine: true });
      return;
    } catch (error) {
      const { reason, answer } = error as { reason?: string; answer?: { path?: string; name?: string; free?: string } };
      if (reason !== 'taken') { fail(error); return; }
      const free = answer?.free ?? '';
      const dot = free.lastIndexOf('.');
      const asked = await askText({
        title: t('「{0}」那里已经有同名的了', answer?.path ?? ''),
        message: t('换一个名字恢复到同一个文件夹里：'),
        input: { value: free, label: t('新名字'), selected: [0, dot > 0 && (/\.(md|markdown)$/i.test(free) || loose) ? dot : free.length] },
        actions: [{ id: 'cancel', label: t('取消') }, { id: 'restore', label: t('恢复'), primary: true }],
        cancelId: 'cancel',
      });
      if (asked.id !== 'restore' || !asked.value.trim()) return;
      name = asked.value.trim();
    }
  }
}

/**
 * 文件夹那一栏的名字（栏的菜单「重命名」，用户 2026-12-13）：只改侧栏里这一栏显示的名字，存在 workbench.json 这一栏上（title），
 * 文件夹本身不改名（我的文档、别的程序正开着的文件夹都改不得）；改成空的、或和文件夹的名字一样，就回到文件夹的名字
 */
export function renameFolderColumn(id: string, title: string) {
  const name = title.replace(/\s+/g, ' ').trim();
  const folderName = workspaceStore.get().folders[id]?.name ?? '';
  updateMeta(meta => {
    const at = meta.groups.findIndex(group => group.folder === id);
    if (at < 0) return null;
    const { title: was, ...rest } = meta.groups[at];
    const now = name && name !== folderName ? name : '';
    if (now === (was ?? '')) return null;
    const next: Column = now ? { ...rest, title: now } : rest;
    const groups = [...meta.groups];
    groups[at] = next;
    return { ...meta, groups };
  });
}

/**
 * 全部展开（文件夹那一栏的菜单，用户 2026-12-13：点了「全部折叠」原地变成「全部展开」）：从根一层层读、一层层展开，附件的 assets/ 不展开；
 * 文件夹很多时只展开前 FOLDERS_EXPANDED_AT_MOST 个（一下子读几千个文件夹太慢），一次最多同时读 6 层
 */
const FOLDERS_EXPANDED_AT_MOST = 200;
export async function expandFolderColumn(id: string) {
  openSection(id);
  let left = FOLDERS_EXPANDED_AT_MOST;
  let layer = [''];
  while (layer.length && left > 0) {
    const next: string[] = [];
    for (let at = 0; at < layer.length && left > 0; at += 6) {
      await Promise.all(layer.slice(at, at + 6).map(async dir => {
        const before = foldersStore.get().levels[id]?.[dir];
        if (before === undefined || before === 'loading') await loadLevel(id, dir);
        const level = foldersStore.get().levels[id]?.[dir];
        if (!level || level === 'loading' || 'error' in level) return;
        for (const folder of level.folders) {
          if (left <= 0) return;
          if (folder.name.toLowerCase() === 'assets') continue;
          if (folder.paired && !folder.count) continue; // 子页面的文件夹（S3）是空的：那一页没有箭头，不展开
          left--;
          setExpandedKey(folderKey(id, folder.path), true);
          next.push(folder.path);
        }
      }));
    }
    layer = next;
  }
}
/** 全部折叠：这一栏里展开着的文件夹都收起 */
export function collapseFolderColumn(id: string) {
  const prefix = `${id}:`;
  treeStore.set(s => ({ ...s, expanded: Object.fromEntries(Object.entries(s.expanded).filter(([key]) => !key.startsWith(prefix))) as Record<string, true> }));
}
/** 这一栏里有没有展开着的文件夹（菜单里那一项是「全部折叠」还是「全部展开」） */
export const folderColumnOpen = (id: string) => Object.keys(treeStore.get().expanded).some(key => key.startsWith(`${id}:`));
/**
 * 这一栏里有没有可以展开的文件夹（菜单里「全部折叠 / 全部展开」要不要出现，用户 2026-12-13 一批里 G 块加的一条：栏里只有文件时没有它）：
 * 根这一层读到了，里面有文件夹（附件的 assets/ 不算，全部展开也不展开它）；展开着的文件夹还在时当然有；根这一层还没读到时不知道，当作有
 */
export function folderColumnHasFolders(id: string): boolean {
  if (folderColumnOpen(id)) return true;
  const level = foldersStore.get().levels[id]?.[''];
  if (!level || level === 'loading' || 'error' in level) return true;
  // 和一页配上的同名文件夹（S3）：里面有东西时那一页有展开箭头，算；空的（Gallery 建了还没放东西）不算
  return level.folders.some(folder => folder.name.toLowerCase() !== 'assets' && !(folder.paired && !folder.count));
}

/**
 * 本地文件夹的根换成了另一个文件夹（原来的改名移走了，原位置又建了一个，比如重新 git clone）：那一栏不读它，问一句（SidebarFolder.tsx）。
 * 接回：当作原来的文件夹，历史和图标接上它的文件；重新添加：当作新文件夹（新 id，那一栏留在原位置），原来的历史留在 Gallery 里不接
 */
export async function chooseFolderRoot(id: string, action: 'rejoin' | 'readd') {
  const name = workspaceStore.get().folders[id]?.name ?? '';
  let done: { id: string; column: string | null };
  try {
    done = await api.folderRootChoice(id, action);
  } catch (error) { fail(error); return; }
  await refreshWorkspace();
  if (done.column) openSection(done.column);
  toast(action === 'rejoin' ? t('已接回「{0}」', name) : t('已把「{0}」当作新文件夹重新添加', name), { routine: true });
}

/**
 * 移除文件夹（本地文件夹那一栏的菜单）：只取消登记，文件夹里的文件一个不动；Gallery 存的历史版本、图标、回收区、文件夹设置都留着，
 * 再添加回来还在。提示条上可以撤销（加回原来的位置）
 */
export async function removeFolderColumn(id: string) {
  const name = workspaceStore.get().folders[id]?.name ?? '';
  let removed: { root: string; after: string | null };
  try {
    removed = await api.removeFolder(id);
  } catch (error) { fail(error); return; }
  await refreshWorkspace();
  toast(t('已从侧边栏移除「{0}」，文件夹里的文件都没动', name), { action: t('撤销'), onAction: () => void addLocalFolder(removed.root, removed.after).then(problem => { if (problem) toast(problem.message); }) });
}

/* 批量的命令（workspace/batch.ts）用的几样，照单项的说法和做法 */
export { copyText, followFolderRename, inEntry, noBinSaid, reloadLevels, referencesSaid, folderWord, pageWord };

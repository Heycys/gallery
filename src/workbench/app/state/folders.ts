import { createStore } from '../lib/store';
import * as api from '../workspace/api';
import { forgetFolderDocs, learnFolderDocs, workspaceStore } from '../workspace/store';
import type { FolderEntryDoc, FolderLevel } from '../workspace/types';
import { setExpandedKey, openSection, treeStore } from './tree';
import { PROJECT_ID, isFolderId } from '../../../shared/project-id.mjs';
import { shortPageId } from '../../../shared/page-links.mjs';

/**
 * 本地文件夹的栏读到的几层（docs/folders.md「The column」）：按需读，一栏一开始只读根那一层，展开一个文件夹时才读它那一层
 * （GET /~fp-<文件夹 id>/__gallery/folder/tree?dir=）。读到的文档放进工作区的 reports（store.ts learnFolderDocs），打开它和打开别的文档一样。
 * 服务器说某个文件夹的文件变了（事件流的 folder <id>），把那一栏读过的几层都重新读一遍；断开后重新连上时（workspace）也是。
 * 带着文档 id 的（folder <id> <doc id>…：外部改名、移动了的文档，id 跟着它走，src/server/folder-runtime.mjs docMoved），先单独读一遍这几篇
 * 换上新的位置和名字，再读那几层：打开着的标签页按 id 跟过去，旧的那一层重新读时不会把它当成没了。
 * 展开的文件夹记在侧栏树的展开状态里（state/tree.ts，存在这台浏览器上），键是 folderKey(id, dir)。
 */
export type LevelState = FolderLevel | 'loading' | { error: string };
/** 「全部文件」读到的一层（A4，docs/folders.md「All files」：GET folder/entries，磁盘上真实的文件夹和文件） */
export type EntriesState = api.EntriesLevel | 'loading' | { error: string };
interface FoldersState { levels: Record<string, Record<string, LevelState>>; entries: Record<string, Record<string, EntriesState>> }

export const foldersStore = createStore<FoldersState>({ levels: {}, entries: {} });

/** 一个文件夹在侧栏树展开状态里的键（state/tree.ts 的 expanded）：<fp id>:<相对路径> */
export const folderKey = (id: string, dir: string) => `${id}:${dir}`;

const setLevel = (id: string, dir: string, level: LevelState | null) => foldersStore.set(s => {
  const own = { ...(s.levels[id] ?? {}) };
  if (level === null) delete own[dir]; else own[dir] = level;
  return { ...s, levels: { ...s.levels, [id]: own } };
});

/**
 * 一栏里文件夹 from 改成了 to（改名、移动）：展开着的它和它里面的展开键跟着换（键是 folderKey：<fp id>:<路径>）。
 * 子页面（S3）：一页展开的键是它的同名文件夹的键，那一对改了名也一样
 */
export function followFolderKeys(id: string, from: string, to: string) {
  if (from === to) return;
  const moved = (key: string) => (key === `${id}:${from}` ? `${id}:${to}` : key.startsWith(`${id}:${from}/`) ? `${id}:${to}${key.slice(id.length + 1 + from.length)}` : key);
  treeStore.set(s => {
    const keys = Object.keys(s.expanded);
    if (!keys.some(key => moved(key) !== key)) return s;
    return { ...s, expanded: Object.fromEntries(keys.map(key => [moved(key), true])) as Record<string, true> };
  });
}

/**
 * 同一层重新读到的一页（同一个文件 id）的同名文件夹换了路径（草稿第一次写标题时连文件夹一起改了名，S2a 留给 S3 的；外部把一对一起改了名、文件 id 跟着走的也是）：
 * 展开着的跟着换到新的键，不收起
 */
function followKids(id: string, before: LevelState | undefined, after: FolderLevel) {
  if (!before || before === 'loading' || 'error' in before) return;
  const was = new Map(before.documents.filter(doc => doc.kids).map(doc => [doc.id, doc.kids!.dir]));
  if (!was.size) return;
  for (const doc of after.documents) {
    const from = was.get(doc.id);
    if (from !== undefined && doc.kids && doc.kids.dir !== from) followFolderKeys(id, from, doc.kids.dir);
  }
}

const reading = new Map<string, Promise<void>>();
/** 读 id 那一栏 dir 那一层（同一层同时只读一次）；quiet：已经有了，重新读时不先变成「正在读」 */
export function loadLevel(id: string, dir: string, quiet = false): Promise<void> {
  const key = folderKey(id, dir);
  const running = reading.get(key);
  if (running) return running;
  const before = foldersStore.get().levels[id]?.[dir];
  if (!quiet) setLevel(id, dir, 'loading');
  const task = api.folderTree(id, dir).then(level => {
    followKids(id, before, level);
    setLevel(id, dir, { folders: level.folders, documents: level.documents, ...(level.pending ? { pending: true } : {}), ...(level.subpages === false ? { subpages: false as const } : {}) });
    // 文件夹还没读完时（C1，pending）这一层没列全：只放进、不拿掉（和「全部文件」没列全的一层一样）
    learnFolderDocs(id, level.pending ? null : dir, level.documents);
  }, (error: Error & { reason?: string }) => {
    // 那一层没了（文件夹被删了、里面没有文档了）：拿掉，它的上一层重新读时它也不在了
    if (error.reason === 'dir' && dir) { setLevel(id, dir, null); learnFolderDocs(id, dir, []); }
    else setLevel(id, dir, { error: error.message });
  }).finally(() => reading.delete(key));
  reading.set(key, task);
  return task;
}

/** 读 id 那一栏 dir 那一层，读到的一定是现在的：正在读的那一次可能是在这之前发出去的，等它读完再读一次 */
export async function loadLevelFresh(id: string, dir: string): Promise<void> {
  const running = reading.get(folderKey(id, dir));
  if (running) await running;
  await loadLevel(id, dir, true);
}

/**
 * 正在移到回收站的几行（tree-place，用户 2026-12-17 第 36 条：“把文档或文件什么的，点击放到回收站会有一个明显的延迟”）：点了就先从侧栏拿掉，
 * 不等服务器和系统回收站的回答（Windows 上那一步一次约 1.4 秒）。键是 <fp id>\n<相对路径>（文档、文件夹、没登记的文件都按路径；文件夹里面的行跟着它一起不画）。
 * 没删成的（出错、系统回收站收不下要问、点了停止、预检就不能删的）马上放回来；删成了的等那一栏重新读过一遍（settleTrashing：读到的已经没有它）再去掉记号，
 * 免得在路上的那一次旧的读回来时它又闪一下。每一次拿掉记的是这一次自己的号（hideTrashing 答它）：放回来时只去掉还是这个号的，
 * 同一行删了、撤销、又删一次时，前一次收尾的放回不会去掉后一次的记号（tree-place 检查）
 */
export const trashingStore = createStore<Record<string, number>>({});
const trashKey = (id: string, path: string) => `${id}\n${path}`;
let trashMark = 0;
/** 拿掉这几行，答这一次的号（放回来时带上它：showTrashing、settleTrashing） */
export function hideTrashing(id: string, paths: readonly string[]): number {
  const mark = ++trashMark;
  if (!paths.length) return mark;
  firstFound = null; // 找过的「第一篇」可能就是要移走的那一篇（navigation.ts leaveForTrash 换到第一篇时跳过它）
  trashingStore.set(s => { const next = { ...s }; for (const path of paths) next[trashKey(id, path)] = mark; return next; });
  return mark;
}
/** 放回这几行：mark 是拿掉时答的号，只去掉还是这个号的（后来又拿掉一次的照旧不画）；不给时都去掉 */
export function showTrashing(id: string, paths: readonly string[], mark?: number) {
  const state = trashingStore.get();
  const mine = (path: string) => { const at = state[trashKey(id, path)]; return at !== undefined && (mark === undefined || at === mark); };
  if (!paths.some(mine)) return;
  firstFound = null;
  trashingStore.set(s => { const next = { ...s }; for (const path of paths) if (mine(path)) delete next[trashKey(id, path)]; return next; });
}
/** 一栏里路径 path 的那一行是不是正在移到回收站（它自己，或它在一个正在移走的文件夹里） */
export function trashingAt(state: Record<string, number>, id: string, path: string) {
  if (state[trashKey(id, path)]) return true;
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) if (state[trashKey(id, path.slice(0, at))]) return true;
  return false;
}
/** 文件夹里的一篇（条目 ~fp-<文件夹 id>/<文件 id>）是不是正在移到回收站（它那一行，或它在一个正在移走的文件夹里） */
export function trashingEntry(slug: string) {
  const report = workspaceStore.get().reports[slug];
  return report?.kind === 'folder' && Boolean(report.workspace) && trashingAt(trashingStore.get(), report.workspace!, report.rel ?? '');
}
/**
 * 删完以后：那一栏读过的几层（和「全部文件」的）都重新读一遍、读到现在的，再把这几行的记号去掉（删成了的已经不在读到的里面，没删成的回来）。
 * also：一起等的（删除那里的 refreshWorkspace：工作区读完前记号先留着，开着两个标签时它的标签不先亮一下）
 */
export async function settleTrashing(id: string, paths: readonly string[], also?: Promise<unknown>, mark?: number) {
  try {
    await Promise.all([
      also?.catch(() => {}),
      ...Object.keys(foldersStore.get().levels[id] ?? {}).map(dir => loadLevelFresh(id, dir)),
      ...Object.keys(foldersStore.get().entries[id] ?? {}).map(async dir => { const running = readingEntries.get(folderKey(id, dir)); if (running) await running; await loadEntries(id, dir, true); }),
    ]);
  } finally { showTrashing(id, paths, mark); }
}

let warmedAt = 0;
/**
 * 系统回收站那个常驻的 PowerShell 先起来（tree-place，用户 2026-12-17 第 36 条；src/server/system-trash.mjs residentShell）：一行的菜单打开、
 * 开始选择多个时调，一分钟最多问一次（它没人问五分钟才退，问一次就重新算）。别的系统、测试的回收站什么都不做
 */
export function warmBin(id: string) {
  const now = Date.now();
  if (now - warmedAt < 60_000) return;
  warmedAt = now;
  void api.folderTrashWarm(id).catch(() => { warmedAt = 0; });
}

const setEntries = (id: string, dir: string, level: EntriesState | null) => foldersStore.set(s => {
  const own = { ...(s.entries[id] ?? {}) };
  if (level === null) delete own[dir]; else own[dir] = level;
  return { ...s, entries: { ...s.entries, [id]: own } };
});
const readingEntries = new Map<string, Promise<void>>();
const readAgain = new Set<string>();
/**
 * 读 id 那一栏「全部文件」的 dir 那一层（A4）：同一层同时只读一次，读着的时候又要重新读（quiet：它变了）的，读完再读一次；quiet 时不先变成「正在读」。
 * 里面登记过的文件放进 reports（learnFolderDocs：那一层没列全的 cut 时只放进、不拿掉）。那一层没了的拿掉，它的上一层重新读时它也不在了
 */
export function loadEntries(id: string, dir: string, quiet = false): Promise<void> {
  const key = folderKey(id, dir);
  const running = readingEntries.get(key);
  if (running) { if (quiet) readAgain.add(key); return running; }
  if (!quiet) setEntries(id, dir, 'loading');
  const task = api.folderEntries(id, dir).then(level => {
    setEntries(id, dir, level);
    learnFolderDocs(id, level.cut ? null : dir, level.files.flatMap(file => (file.doc ? [file.doc] : [])));
  }, (error: Error & { reason?: string }) => {
    if (error.reason === 'dir' && dir) setEntries(id, dir, null);
    else setEntries(id, dir, { error: error.message });
  }).finally(() => {
    readingEntries.delete(key);
    if (readAgain.delete(key)) void loadEntries(id, dir, true);
  });
  readingEntries.set(key, task);
  return task;
}
/**
 * dir 那一层读到现在的（新建的文件：它那一行要画出来）：侧栏读过的那一层，和「全部文件」读过的同一层（读过才读）。正在读的那一次可能是建之前发出去的：等它读完再读
 */
export async function loadFresh(id: string, dir: string): Promise<void> {
  const key = folderKey(id, dir);
  const entries = foldersStore.get().entries[id]?.[dir] !== undefined;
  await Promise.all([
    loadLevelFresh(id, dir),
    entries ? (async () => { const running = readingEntries.get(key); if (running) await running; await loadEntries(id, dir, true); })() : null,
  ]);
}

/** 改名、删除或重新连上时，重读这一栏「全部文件」里已读过的各层。 */
export function reloadEntries(id: string) {
  for (const dir of Object.keys(foldersStore.get().entries[id] ?? {})) void loadEntries(id, dir, true);
}
/** 「全部文件」读到、列全了的一层（不是正在读、出错、cut 的） */
const entriesRead = (id: string, dir: string) => {
  const level = foldersStore.get().entries[id]?.[dir];
  return Boolean(level && level !== 'loading' && !('error' in level) && !level.cut);
};

/**
 * 一层换了顺序（同一个文件夹里拖动，阶段 P6）：侧栏先照新顺序画（docs 是文档的 id、folders 是文件夹的名字，没列到的照原样排在后面），
 * 不等服务器；服务器存好以后说 folder <id>，读回来是同样的顺序
 */
export function reorderLevel(id: string, dir: string, order: { docs?: string[]; folders?: string[] }) {
  const level = foldersStore.get().levels[id]?.[dir];
  if (!level || level === 'loading' || 'error' in level) return;
  const by = <T>(list: string[] | undefined, keyOf: (item: T) => string) => (a: T, b: T) => {
    if (!list) return 0;
    const at = (item: T) => { const index = list.indexOf(keyOf(item)); return index < 0 ? list.length : index; };
    return at(a) - at(b);
  };
  setLevel(id, dir, { ...level, folders: [...level.folders].sort(by(order.folders, folder => folder.name)), documents: [...level.documents].sort(by(order.docs, doc => doc.id)) });
}

/** 一个文件夹的图标先在侧栏里换上（它所在的那一层），不等服务器；服务器存好以后说 folder <id>，读回来是同样的 */
export function setFolderIcon(id: string, dir: string, icon: string | null) {
  const parent = dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '';
  const level = foldersStore.get().levels[id]?.[parent];
  if (!level || level === 'loading' || 'error' in level) return;
  setLevel(id, parent, { ...level, folders: level.folders.map(folder => (folder.path === dir ? { name: folder.name, path: folder.path, ...(icon ? { icon } : {}) } : folder)) });
}

/**
 * 那一栏读过的几层都重新读（文件变了）。侧栏没读到它那一层、单独知道的几篇（地址栏、页面里的链接、外部改名移动时单独读的：learnFolderDocs(id, null, …)）
 * 那几层重新读时管不到，单独再问一遍：还在的换上现在的位置和名字，没了的（移至回收站、删了、移出了文件夹）从 reports 拿掉，它的老地址说找不到，
 * 不再打开一篇不在了的（5a-T）。asked：刚问过的几篇（followFolders），不再问
 */
const askingAgain = new Set<string>();
// 问着的时候又说变了的（FA4：单独打开的文件第一次被读时说一次，它的页面要旁边的文件被挡时又说一次，两次挨得很近）：问完再问一次，不丢后一次
const askAfter = new Set<string>();
function askOneAgain(id: string, slug: string) {
  const doc = slug.slice(slug.indexOf('/') + 1);
  askingAgain.add(slug);
  void api.folderDoc(id, doc).then(answer => learnFolderDocs(id, null, [answer]), (error: Error & { reason?: string }) => { if (error.reason === 'missing') forgetFolderDocs(id, [slug]); })
    .finally(() => {
      askingAgain.delete(slug);
      if (askAfter.delete(slug) && workspaceStore.get().reports[slug]) askOneAgain(id, slug);
    });
}
function reloadFolder(id: string, asked: ReadonlySet<string> = new Set()) {
  const read = foldersStore.get().levels[id] ?? {};
  // 首次扫描的完成通知可能早于旧请求的响应，等它结束后再读，避免侧栏保留未配对的文件夹。
  for (const dir of Object.keys(read)) void loadLevelFresh(id, dir);
  for (const report of Object.values(workspaceStore.get().reports)) {
    if (report.kind !== 'folder' || report.workspace !== id || asked.has(report.slug)) continue;
    const rel = report.rel ?? '';
    // 侧栏不列的（A3，unlisted）那一层重新读时管不到：单独再问；「全部文件」读过、列全了的那一层（A4）管得到，它变了自己会重新读
    const parent = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if ((!report.unlisted && parent in read) || entriesRead(id, parent)) continue;
    if (askingAgain.has(report.slug)) askAfter.add(report.slug);
    else askOneAgain(id, report.slug);
  }
}

let following = false;
/** 开始听文件夹变了的消息（侧栏第一次画出一个本地文件夹的栏时） */
export function followFolders() {
  if (following) return;
  following = true;
  api.onFolderChange(message => {
    const [id, ...moved] = message.split(' ');
    if (!isFolderId(id)) return;
    foldersHeard += 1;
    if (!moved.length) return reloadFolder(id);
    // 每个 id 问到的那一篇（3p：合并掉的 id 问到的是合并它的那一篇，服务器按 resolve 答）
    // 文件夹说找不到的（移至回收站、删了）：从 reports 拿掉（5a-T）
    const found = new Map<string, string>();
    void Promise.all(moved.map(doc => api.folderDoc(id, doc).then(answer => { learnFolderDocs(id, null, [answer]); found.set(doc, answer.id); }, (error: Error & { reason?: string }) => { if (error.reason === 'missing') forgetFolderDocs(id, [`~${id}/${doc}`]); }))).then(async () => {
      reloadFolder(id, new Set(moved.map(doc => `~${id}/${doc}`)));
      // 打开着的是其中一篇的老地址：别的文件夹里的（3p：别的程序把它移到另一个登记的文件夹，登记表按 inode 跟了过来，文件 id 不变），
      // 或者一个合并掉的 id（待确认的记录接受了它，它的 id 指向那条记录）：标签页跟到新地址（navigation 在这里按需取，免得两边互相引用）
      const { currentEntry, openReport } = await import('./navigation');
      const open = currentEntry();
      if (!open || !FOLDER_HASH.test(open)) return;
      for (const [asked, now] of found) {
        const target = `~${id}/${now}`;
        if (open === target || !open.endsWith(`/${asked}`)) continue;
        if (workspaceStore.get().reports[target]) void openReport(target, { skipGuard: true, push: false });
        return;
      }
    });
  });
  // 「全部文件」读过的几层里变了的（A4，entries <id>[ <层>…]）：只重新读那几层；没说哪几层时读过的都重新读
  api.onEntriesChange(message => {
    const [id, ...dirs] = message.split(' ');
    if (!isFolderId(id)) return;
    const read = foldersStore.get().entries[id] ?? {};
    const named = dirs.flatMap(dir => { try { return [dir === '.' ? '' : decodeURIComponent(dir)]; } catch { return []; } });
    for (const dir of dirs.length ? named : Object.keys(read)) if (dir in read) void loadEntries(id, dir, true);
  });
  api.onWorkspaceChange(() => {
    foldersHeard += 1;
    for (const id of Object.keys(foldersStore.get().levels)) if (workspaceStore.get().folders[id]) reloadFolder(id);
    for (const id of Object.keys(foldersStore.get().entries)) if (workspaceStore.get().folders[id]) reloadEntries(id);
  });
}

const FOLDER_HASH = new RegExp(`^~(${PROJECT_ID})/([^/]+)(?:/.*)?$`);
const answers = new Map<string, Promise<boolean>>();
const answered = new Set<string>();
/** 地址（hash）是不是本地文件夹里一篇文档的、它的文件夹登记着、还没问过它：这时先别打开别的（navigation.ts ensureCurrent 等它） */
export function folderAddressWaits(hash: string) {
  const match = FOLDER_HASH.exec(hash);
  return !answered.has(hash) && Boolean(shortPageId(hash) || (match && isFolderId(match[1]) && workspaceStore.get().folders[match[1]]));
}
/**
 * 地址栏里是本地文件夹里一篇文档的地址（#~fp-<文件夹 id>/<标题的词>-<页面 id>），侧栏还没读到它那一层：单独读这一篇（按它的链接问文件夹的运行时：
 * 页面 id 是文件 id 算出来的，运行时按链接找到那一篇，docs/folders.md「The runtime」），
 * 放进 reports，再把它上面的几层文件夹展开，侧栏里看得见它。同一个地址只问一次；答的是找到了没有
 */
export function learnFolderAddress(hash: string): Promise<boolean> {
  const known = answers.get(hash);
  if (known) return known;
  const answer = (async () => {
    // 冷启动时八位链接还没有对应的侧栏条目。只问一次登记表，再按完整 id 读目标文件。
    const page = shortPageId(hash);
    const match = FOLDER_HASH.exec(page ? await api.resolvePage(page) ?? '' : hash);
    if (!match || !isFolderId(match[1]) || !workspaceStore.get().folders[match[1]]) return false;
    const [, id, link] = match;
    const found = await api.folderDoc(id, link);
    learnFolderDocs(id, null, [found]);
    // 侧栏不列的（A3：按路径打开的、隐藏的格式）侧栏里没有那一行，不展开它上面的几层
    if (!found.unlisted) revealFolderDoc(id, found.dir);
    return true;
  })().catch(() => false).finally(() => {
    answered.add(hash);
    answers.delete(hash);
  });
  answers.set(hash, answer);
  return answer;
}

/**
 * 本地文件夹 id 里的一篇文档（按它的文件 id）放进 reports，侧栏还没读到它那一层也一样（页面里的链接、搜索结果指着它时）：
 * 答它的条目（~fp-<文件夹 id>/<文件 id>），找不到时答 null。已经知道的不再问
 */
export async function learnFolderDoc(id: string, doc: string): Promise<string | null> {
  const entry = `~${id}/${doc}`;
  if (workspaceStore.get().reports[entry]) return entry;
  if (!isFolderId(id) || !workspaceStore.get().folders[id]) return null;
  try {
    learnFolderDocs(id, null, [await api.folderDoc(id, doc)]);
    return workspaceStore.get().reports[entry] ? entry : null;
  } catch { return null; }
}

/**
 * 统一文件夹里的「第一篇」（5a-P）：旧工作区打开着的没了、地址打不开时进「目录里的第一份」，统一文件夹的侧栏里只有文件夹，没有那样的目录，
 * 这里是它的样子：侧栏里第一个（还在的）文件夹那一栏里看得见的第一篇，也就是根那一层排在最前的文档；根上只有文件夹时进第一个文件夹找，
 * 一层层往下（附件的 assets/ 侧栏不列，也不进），那一栏一篇都没有时看下一栏。读过的层用读过的，没读的单独问（不放进侧栏）；找到的那一篇
 * 放进 reports、上面几层展开。找过、之后文件夹没变过（folder、workspace 事件）时答找到的条目（一篇都没有时 null）；没找过时开始找，
 * 先答找的那一次（找完 navigation.ts ensureCurrent 再来一次）
 */
let firstFound: { key: string; entry: string | null } | null = null;
let firstSeeking: Promise<void> | null = null;
/** 听到的文件夹变化（followFolders），找过的「第一篇」作废 */
let foldersHeard = 0;
export function firstFolderDoc(): string | null | Promise<void> {
  const ws = workspaceStore.get();
  const columns = ws.meta.groups.map(group => group.folder).filter((id): id is string => {
    const info = id ? ws.folders[id] : undefined;
    return Boolean(info?.there && !info.replaced && !info.loose);
  });
  const key = `${columns.join(',')} ${foldersHeard}`;
  if (firstFound?.key === key && (firstFound.entry === null || (ws.reports[firstFound.entry] && !trashingEntry(firstFound.entry)))) return firstFound.entry;
  firstSeeking ??= seekFirst(columns, key).finally(() => { firstSeeking = null; });
  return firstSeeking;
}
async function seekFirst(columns: string[], key: string) {
  for (const id of columns) {
    const found = await firstIn(id, '', 0);
    if (!found) continue;
    const entry = `~${id}/${found.doc.id}`;
    learnFolderDocs(id, null, [found.doc]);
    revealFolderDoc(id, found.dir);
    // 放不进 reports（那一栏刚被移除）就当没找到，免得一直再找
    firstFound = { key, entry: workspaceStore.get().reports[entry] ? entry : null };
    return;
  }
  firstFound = { key, entry: null };
}
async function firstIn(id: string, dir: string, depth: number): Promise<{ doc: FolderEntryDoc; dir: string } | null> {
  const read = foldersStore.get().levels[id]?.[dir];
  const level = read && read !== 'loading' && !('error' in read) ? read : await api.folderTree(id, dir).catch(() => null);
  if (!level) return null;
  // 正在移到回收站的几行不算（tree-place：打开着的那篇移走时换到这里，navigation.ts leaveForTrash）
  const trashing = trashingStore.get();
  const doc = level.documents.find(each => !trashingAt(trashing, id, each.path));
  if (doc) return { doc, dir };
  if (depth >= 32) return null;
  for (const folder of level.folders) {
    if (folder.name.toLowerCase() === 'assets' || trashingAt(trashing, id, folder.path)) continue;
    const found = await firstIn(id, folder.path, depth + 1);
    if (found) return found;
  }
  return null;
}

/** 一篇本地文件夹的文档（条目 ~fp-<文件夹 id>/<文件 id>）在侧栏里看得见：它所在的那一栏打开，上面几层展开 */
export function revealFolderEntry(slug: string) {
  const report = workspaceStore.get().reports[slug];
  if (report?.kind !== 'folder' || !report.workspace) return;
  const rel = report.rel ?? '';
  revealFolderDoc(report.workspace, rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
}

/** 展开一篇文档上面的几层文件夹（地址栏里打开它、从别处跳到它时），这一栏也打开 */
export function revealFolderDoc(id: string, dir: string) {
  const column = workspaceStore.get().meta.groups.find(group => group.folder === id);
  if (column) openSection(column.id);
  const parts = dir ? dir.split('/') : [];
  for (let at = 1; at <= parts.length; at++) setExpandedKey(folderKey(id, parts.slice(0, at).join('/')), true);
}

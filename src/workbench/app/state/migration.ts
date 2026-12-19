import { toast } from '../components/Toast';
import { createStore } from '../lib/store';
import * as api from '../workspace/api';
import { t } from '../../../shared/i18n/index.mjs';
import type { Migration, MigrationCardState, MigrationFound, MigrationStatus } from '../workspace/types';

/**
 * 迁移卡片的状态（4a-2，docs/folders.md「The migration card」，定稿 9.7）：服务器读到的旧版内容（found，只按名字找）、gallery migrate 写的状态文件
 * （list，最新的在前）、卡片自己的那份（card：稍后、收起过的），和这个标签页里卡片开着哪一个（open，迁移 id；null 是没开）。
 * 卡片只读这些，不执行迁移：迁移只由 Agent 用 gallery migrate 做。on：服务说迁移卡片开着（GET migration 的 on），没开时什么都不显示
 */
interface MigrationState {
  on: boolean;
  found: MigrationFound;
  card: MigrationCardState;
  list: Migration[];
  open: string | null;
  /** 侧栏要的那几样（on、found、card、list）：只在侧栏看得出的地方变了（状态、来源、稍后）才换一个对象，进度每 0.4 秒一次不让整个侧栏重画 */
  side: MigrationSide;
  /** 「开始迁移」正在交给服务的那一处（source:<发现的 id>，或迁移 id）：按钮转圈、别的开始按钮先不能点 */
  starting: string | null;
  /** 一份计划点了「开始迁移」，服务没有执行（挡住的原因的 code；other：另一个正在提交的迁移）：计划卡片上说 */
  refused: { id: string; reason: string; other: string | null } | null;
}
export interface MigrationSide { on: boolean; found: MigrationFound; card: MigrationCardState; list: Migration[] }
const NOTHING: MigrationFound = { workspaces: [], defaultFolder: null, folders: [], total: 0 };
const EMPTY_SIDE: MigrationSide = { on: false, found: NOTHING, card: { later: null, seen: {} }, list: [] };
export const migrationStore = createStore<MigrationState>({ ...EMPTY_SIDE, open: null, side: EMPTY_SIDE, starting: null, refused: null });
// 侧栏看得出的那些：变了才换 side
const sideKey = (side: MigrationSide) => JSON.stringify([side.on, side.found, side.card.later, side.list.map(each => [each.id, statusOf(each), each.sources.map(source => [source.root, source.workspaceId])])]);

/** 路径比较：斜杠统一、去掉末尾的斜杠、不分大小写（Windows 和 macOS 的盘不分；Linux 上只差大小写的两个文件夹极少见，认错也只是开错一张卡片） */
export const pathKey = (value: string | null | undefined) => String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const samePath = (a: string | null | undefined, b: string | null | undefined) => Boolean(a) && Boolean(b) && pathKey(a) === pathKey(b);

/**
 * 这个标签页点「开始迁移」、服务接下来的迁移（startMigration 回答 ok 的 id）。服务先写出计划、再开始执行，
 * 中间那一下状态文件还是 planned：这里照“正在迁移”说，卡片不闪一下计划（4a-2）。只在这个标签页里记，刷新就没了
 */
const startedHere = new Set<string>();

/**
 * 迁移现在的状态：状态文件写着 running、执行它的进程却已经不在了（服务器或命令在中途结束了），卡片照下一次启动会写的那样说：暂停了，原因 interrupted；
 * 这个标签页刚让服务执行、还没写到 running 的计划（没被挡住）：running
 */
export function statusOf(migration: Migration): MigrationStatus {
  if (migration.status === 'planned' && !migration.blocked && startedHere.has(migration.id)) return 'running';
  return migration.status === 'running' && migration.owner && !migration.owner.alive ? 'paused' : migration.status;
}
const interrupted = (migration: Migration) => migration.status === 'running' && statusOf(migration) === 'paused';
export const reasonOf = (migration: Migration) => (interrupted(migration) ? { code: 'interrupted', message: '', files: [], id: null, documents: [], folders: [] } : migration.reason);
/** 下一步（引擎写的 next）；进程不在了的 running 照下一次启动会写的那样：接着做 */
export const nextOf = (migration: Migration) => (interrupted(migration) ? { action: 'resume' as const, id: migration.id } : migration.next);

/** 管着路径 root 的那个迁移（最新的那个，状态文件里的哪个来源是它；工作区也按 ws- id 认）；没有时 null */
export function migrationFor(root: string | null | undefined, ws?: string | null, list = migrationStore.get().list): Migration | null {
  return list.find(migration => migration.sources.some(source => samePath(source.root, root) || (ws && knownBy(source, ws)))) ?? null;
}
/** 迁移的这处来源是不是工作区 ws：它的任何一种写法的 id（经联接登记的那种也算；4a-2 安全评审 H1） */
export const knownBy = (source: Migration['sources'][number], ws: string) => source.workspaceId === ws || (source.workspaceIds ?? []).includes(ws);
/** 这个路径的旧版内容点过「稍后」 */
export const laterFor = (root: string | null | undefined, card = migrationStore.get().card) => Boolean(root) && (card.later?.roots ?? []).some(each => samePath(each, root));

/** 迁移的名字：一处来源是它的文件夹名，几处是第一处的名字加「等 N 处」 */
export const sourceNameOf = (migration: Migration) => migration.sources[0]?.name || migration.sources[0]?.root || migration.id;

/** 收下服务器的回答；该自动弹出的卡片弹出来（见 popUp） */
function take(facts: Awaited<ReturnType<typeof api.migrationFacts>>) {
  const on = facts.on === true;
  const list = on ? (facts.migrations ?? []) : [];
  migrationStore.set(s => {
    // 开着的那张，它的迁移不在了（被新计划代替、状态文件删了）：关上
    const open = s.open && list.some(migration => migration.id === s.open) ? s.open : null;
    const next = { on, found: on ? facts.found ?? NOTHING : NOTHING, card: facts.card ?? { later: null, seen: {} }, list };
    return { ...s, ...next, open, side: sideKey(next) === sideKey(s.side) ? s.side : next };
  });
  popUp();
}

// 这个标签页自动弹出过的（迁移 id:状态）：服务器记的 seen 还没写到时不再弹一次
const popped = new Set<string>();
/**
 * 自动弹出（定稿 9.7：Agent 跑出计划后卡片自动弹出这份计划；进度、暂停、出错、完成也一样）：最新的那个迁移，它现在的状态还没收起过（card.seen）、
 * 这个标签页也还没弹过，卡片又没开着别的，就打开它。进行中的收起过一次以后只剩右下角那一条，不再弹
 */
function popUp() {
  const { list, card, open } = migrationStore.get();
  if (open) return;
  const newest = list[0];
  if (!newest) return;
  const status = statusOf(newest);
  // 这个标签页的「开始迁移」还在等服务回答：服务刚写出的计划不弹，回答以后由 startMigration 打开（被挡住的照样打开，带原因）
  if (status === 'planned' && newest.by === 'workbench' && migrationStore.get().starting) return;
  if (status === 'superseded' || card.seen[newest.id] === status || popped.has(`${newest.id}:${status}`)) return;
  popped.add(`${newest.id}:${status}`);
  migrationStore.set(s => ({ ...s, open: newest.id }));
}

/** 重新读一次（并发的合并成一次，读着的时候又要读就读完再读一次）；读不到时照旧 */
let loading: Promise<void> | null = null;
let again = false;
export function loadMigration(): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    try {
      do {
        again = false;
        take(await api.migrationFacts());
      } while (again);
    } catch { /* 服务器不在：照旧 */ } finally { loading = null; }
  })();
  return loading;
}

/**
 * 跟着服务器：事件流说 migration（状态文件写了，进度最多 0.4 秒一次）就重新读；工作区变了（登记了文件夹、迁完了一个工作区）也读，
 * 一阵变动只读一次（600ms 内的合在一起）。返回的函数停下来
 */
export function followMigration(): () => void {
  void loadMigration();
  let timer = 0;
  const soon = () => { clearTimeout(timer); timer = window.setTimeout(() => void loadMigration(), 600); };
  const unheard = [api.onMigrationChange(() => void loadMigration()), api.onWorkspaceChange(soon)];
  return () => { clearTimeout(timer); unheard.forEach(stop => stop()); };
}

/** 打开迁移 id 的卡片（侧栏里栏头的标记、「添加文件夹…」里的那一句、设置里的入口、右下角那一条） */
export function openMigration(id: string) {
  migrationStore.set(s => ({ ...s, open: id }));
}

/** 收起卡片：记下这个迁移在现在的状态下收起过（服务器的 card.json，所有标签页一样），同一个状态不再自动弹出 */
export function closeMigration() {
  const { open, list } = migrationStore.get();
  migrationStore.set(s => ({ ...s, open: null, refused: null }));
  const migration = list.find(each => each.id === open);
  if (!migration) return;
  const status = statusOf(migration);
  popped.add(`${migration.id}:${status}`);
  if (migrationStore.get().card.seen[migration.id] === status) return;
  migrationStore.set(s => ({ ...s, card: { ...s.card, seen: { ...s.card.seen, [migration.id]: status } } }));
  void api.changeMigrationCard({ seen: { id: migration.id, status } }).catch(() => {});
}

/**
 * 发现结果里管着路径 root 的那一处的 id（开始迁移时交给服务的 source：旧版工作区的 ws- id、默认文件夹里的旧版文档 default、
 * 有旧版文档的本地文件夹的 fp- id）；找不到的是 null
 */
export function sourceIdOf(root: string | null | undefined, found = migrationStore.get().found): string | null {
  const workspace = found.workspaces.find(each => samePath(each.root, root));
  if (workspace) return workspace.ws;
  if (found.defaultFolder && samePath(found.defaultFolder.root, root)) return 'default';
  return found.folders.find(each => samePath(each.root, root))?.id ?? null;
}

/**
 * 「开始迁移」（4a-2，用户 2026-12-08：卡片上也直接给个开始迁移按钮，用户点一下就能直接跑）：发现的那一处（source）由服务当场出计划接着执行，
 * 一份计划或停下的迁移（id）由服务执行；卡片打开那个迁移，之后照状态文件显示进行中、完成。计划被挡住时服务不执行：source 的那份计划照常写下，
 * 卡片打开它（挡住的原因在计划里）；id 的那份在卡片上说服务为什么没执行。正在迁的、找不到的说一句
 */
const REFUSED_SAID = (reason: string): string | undefined => ({
  busy: t('这处内容正在迁移'), source: t('没有找到这处旧版内容：它可能已经迁移或移走了'), nothing: t('没有要迁移的旧版内容'),
  off: t('统一文件夹没有打开，不能从这里迁移'), token: t('页面过期了，刷新一下再试'),
} as Record<string, string>)[reason];
export async function startMigration(target: { source: string } | { id: string }) {
  if (migrationStore.get().starting) return;
  const key = 'source' in target ? `source:${target.source}` : target.id;
  migrationStore.set(s => ({ ...s, starting: key, refused: null }));
  let open: string | null = null;
  try {
    open = (await api.startMigration(target)).id;
    if (open) startedHere.add(open);
  } catch (error) {
    const { reason = 'error', answer } = error as Error & { reason?: string; answer?: { id?: string } };
    if ('id' in target && reason !== 'busy') {
      migrationStore.set(s => ({ ...s, refused: { id: target.id, reason, other: answer?.id ?? null } }));
      open = target.id;
    } else if (answer?.id && reason !== 'nothing') open = answer.id;
    else toast(REFUSED_SAID(reason) ?? t('没有开始迁移（{0}），可以再试一次', reason), { tone: 'error', duration: 5000 });
  } finally {
    migrationStore.set(s => ({ ...s, starting: null }));
  }
  await loadMigration();
  if (open && migrationStore.get().list.some(each => each.id === open)) openMigration(open);
}

/** 完成的卡片上备份旁边的「显示」：在系统的文件管理器里打开这个迁移的备份（服务按状态文件找，页面不给路径） */
export async function revealMigrationBackup(id: string) {
  try {
    const { opened, why } = await api.revealMigrationBackup(id);
    if (!opened) toast(t('没有打开文件夹：{0}', why ?? ''), { duration: 5000 });
  } catch (error) {
    toast((error as Error).message || t('操作失败'), { tone: 'error', duration: 5000 });
  }
}

/** 「稍后」：这些旧版内容的提示不再出现（服务器记下，换标签页、重启都一样），只剩栏头的「旧版」标记，点它再出现 */
export function migrateLater(roots: string[]) {
  migrationStore.set(s => { const card = { ...s.card, later: { at: new Date().toISOString(), roots: [...(s.card.later?.roots ?? []), ...roots] } }; return { ...s, card, side: { ...s.side, card } }; });
  void api.changeMigrationCard({ later: roots }).catch(() => {});
}

/** 提示再出现（点了栏头的「旧版」） */
export function migrateNotesAgain() {
  migrationStore.set(s => { const card = { ...s.card, later: null }; return { ...s, card, side: { ...s.side, card } }; });
  void api.changeMigrationCard({ again: true }).catch(() => {});
}

import type { CSSProperties, KeyboardEvent } from 'react';
import { Icon } from '../../components/Icon';
import { useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import type { PageDatabase } from '../../session/protocol';
import { sessionStore } from '../../session/sessionStore';
import { paneFrame } from '../../session/frames';
import { bindFocused, type PaneHandle } from '../../session/panes';
import { setMobileOpen } from '../../state/sidebar';

/**
 * 打开着的这一篇文档里的多维表格，列在它那一行下面（docs/workbench.md「The sidebar」）：
 * 多维表格不是页面，这几行只是进整页的捷径，所以只列打开着的这一篇（侧栏从不读文件内容：名字和有几个是页面自己报的，session 的 databases），
 * 这篇文档在侧栏里出现的每一行（文件夹那一栏、收藏、合集、单独打开的文件）下面都列；换到别的文档就没了。一个多维表格一行，缩进比文档深一级，没有箭头、不能收起，
 * 行首是多维表格的图标，名字是页面按前面最近的标题定的（重名的带 2、3）。点一下（回车、空格也行）是把它整页打开（命令 database-full，页面报回 full），
 * 这时那一行是当前项（灰底），文档那一行不再是当前项；退出整页（Esc、整页按钮、再点文档那一行）后当前项回到文档那一行。没有 ＋ 和 ···，右键没有菜单，不能拖、不能改名、不能移动：
 * 行上没有 data-id、data-scope，useTreeDnd.ts 和别的认条目的地方都认不出它。钩子：.row.db-row[data-database=块 id 或 #n][data-doc=条目]；收藏、合集、「临时文件」里
 * 外面还有一层 .db-rows[data-doc=条目]，本地文件夹那一栏里没有（一栏是扁平的一列：它们是行模型里文档那一行后面的几行，SidebarFolder.tsx ColumnDatabaseRow，树里的一项）
 */
const NONE: PageDatabase[] = [];

/** 这篇文档（条目 entry）此刻在页面上的多维表格，和整页打开着的那一个的 key（不在列表里的当没有）；它不是打开着的那一篇、页面没连上时没有 */
export function useDatabaseRows(entry: string | null | undefined): { list: PageDatabase[]; full: string | null } {
  const list = useStore(sessionStore, s => (entry && s.slug === entry && s.connected ? s.databases : undefined)) ?? NONE;
  const full = useStore(sessionStore, s => (entry && s.slug === entry && s.connected ? s.full ?? null : null));
  return { list, full: full !== null && list.some(one => one.key === full) ? full : null };
}

/**
 * 页面接了命令以后，键盘的焦点回到页面：Esc 退出整页要它在页面里（点侧栏的行时焦点在工作台上）；手机上盖着页面的侧栏抽屉也收起（打开一篇文档时一样：navigation.ts goTo）。
 * 分屏（SV8）：是发命令的那一栏的页面（句柄绑定的；等回答时它换了页面就不给）
 */
const focusPage = (here: PaneHandle) => {
  if (!here.alive()) return;
  setMobileOpen(false);
  paneFrame(here.pane)?.focus({ preventScroll: true });
};

/** 把这篇文档（条目 entry）的多维表格 key 整页打开（焦点栏的页面：这几行列的是它的） */
export async function openDatabase(entry: string, key: string) {
  const here = bindFocused();
  if (here.slug !== entry) return;
  const reply = await here.command('database-full', { key });
  if (reply.ok) focusPage(here);
}

/**
 * 点文档那一行：这篇文档的一个多维表格正整页开着时，是退出整页（文档那一行不是当前项了，点它就是回到它），返回 true；别的情况返回 false，文档那一行照常办
 */
export function leaveFull(entry: string): boolean {
  const s = sessionStore.get();
  if (s.slug !== entry || !s.connected || !s.full || !s.databases?.some(one => one.key === s.full)) return false;
  const here = bindFocused();
  void here.command('database-full', { key: s.full, open: false }).then(reply => { if (reply.ok) focusPage(here); });
  return true;
}

export function DatabaseRows({ entry, rows, depth }: { entry: string; rows: { list: PageDatabase[]; full: string | null }; depth: number }) {
  if (!rows.list.length) return null;
  return (
    <div className="db-rows" data-doc={entry}>
      {rows.list.map(one => <DatabaseRow key={one.key} entry={entry} one={one} depth={depth} selected={rows.full === one.key} />)}
    </div>
  );
}

/** 一个多维表格那一行；level（本地文件夹那一栏给）：它是树里的一项（role="treeitem"、aria-level），别处是一个按钮 */
export function DatabaseRow({ entry, one, depth, selected, level }: { entry: string; one: PageDatabase; depth: number; selected: boolean; level?: number }) {
  const open = () => void openDatabase(entry, one.key);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
  };
  return (
    <div
      className={cls('row db-row', selected && 'selected')}
      role={level === undefined ? 'button' : 'treeitem'}
      aria-level={level}
      tabIndex={0}
      aria-current={selected ? 'page' : undefined}
      style={{ '--depth': depth } as CSSProperties}
      data-database={one.key}
      data-doc={entry}
      onClick={open}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={onKeyDown}
    >
      <div className="row-icon"><span className="pg-icon"><Icon name="database" /></span></div>
      <div className="row-title" data-tip-cut="">{one.name}</div>
    </div>
  );
}

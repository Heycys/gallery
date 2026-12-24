import { useEffect, useMemo, useRef } from 'react';
import { FileIcon, Icon, parentName } from '../../components/Icon';
import { MenuList, type MenuEntry, type OpenHow } from '../../components/Menu';
import { togglePopover, usePopoverOwner } from '../../components/Popover';
import { createStore, useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { openReport } from '../../state/navigation';
import { clickIntent } from '../../state/tabOpen';
import { backlinks, folderDoc, onFolderChange, type Backlink, type BacklinksAnswer } from '../../workspace/api';
import { notWholeSaid } from '../../workspace/askLinks';
import { learnFolderDocs, workspaceStore, type WorkspaceState } from '../../workspace/store';
import { useBarPaneId } from '../topbar/barPane';
import { iconOfFile } from '../preview/kinds';
import { splitName } from '../sidebar/SidebarFolder';
import { readFolderChange } from '../../../../shared/folder-events.mjs';
import { fileOfEntry } from '../../../../shared/project-id.mjs';
import { t } from '../../../../shared/i18n/index.mjs';
import './backlinks.css';

/**
 * 顶栏的「N 个引用」（0.5.2 双链，方案 3.5；用户的原话：“反向链接，在文档标题附近低调显示「3 个引用」，点击展开来源列表”，位置照推荐的 A：顶栏右边、「批注」左边）。
 * 文件夹里的文档（Topbar.tsx，所有格式）和文件视图（FileBar.tsx：图片、PDF、音视频、信息页，放在「···」左边）都有；单独打开的文件、预览授权、自定义页、旧版工作区的文档没有（由挂它的地方判断）。
 * - 问：GET folder/backlinks（workspace/api.ts backlinks），文档按它的文件 id，没有记录的文件按路径。没人引用（0）、索引还没读到、问不到（还没有这条路由、出错）时什么都不画：
 *   没有 0，没有转圈。索引在建（pending）时画已经读到的数，每 2 秒再问，最多 30 次。
 * - 刷新：这个文件夹有变化（onFolderChange）时去抖 1 秒重问；换到这一篇（换文档、切标签）时问；窗口拿回焦点时问（别的文件夹改了，等这时才跟上）。
 * - 上次的答案按“文件夹 + 文档”记在模块里（学 topbar/DocFacts.tsx 的 known）：换文档、刷新时先照记着的画，问回来不同再换，不闪；
 *   第一次（没有记着的）答案晚到时淡入。列表开着时个数变成 0，按钮留着托住列表（同批注的按钮）。
 * - 样子：链接图标加「3 个引用」，12px、--texTer，平时没有底色，悬停灰底，列表开着时是按下的灰底（同 .annot-open），无边框、不是胶囊、不用蓝（topbar.css .bl-btn）；
 *   窄的时候（单栏窗口 720px 以下、分屏这一栏的顶栏 480px 以下）只留图标加数字。
 * - 列表（BacklinkList）：togglePopover 加 MenuList，宽 320，一篇一行两行字：文件名（Gallery 文档不带 .html，同侧栏、标签）、灰字所在路径
 *   （根上的写它那一栏的名字，别的文件夹的写成「文件夹名 / 路径」），行首是文件图标；按修改时间新的在前，最多 50 行，多的留一行「还有 N 篇」。
 *   点一行按侧栏的规矩打开来源文档（单击当前标签，Ctrl/⌘+点击、中键、Mod+Enter 新标签，Alt 在右侧：Menu.tsx onOpen、state/tabOpen.ts clickIntent），
 *   第一版只打开来源文档，不跳到引用所在的位置
 */

/** 一个按钮问的是什么：folder 是文件夹（fp-…），slug 是文件夹里有记录的一篇（~fp-…/文件 id），rel 是没有记录的文件的路径 */
export type BacklinksOf = { folder: string; slug: string } | { folder: string; rel: string };

/** 记着的答案（问不到的是 null：什么都不画） */
const answers = createStore<Record<string, BacklinksAnswer | null>>({});
const keyOf = (of: BacklinksOf) => ('rel' in of ? `${of.folder}|path:${of.rel}` : `${of.folder}|doc:${fileOfEntry(of.slug) ?? of.slug}`);

/**
 * 同一篇同时只问一次（分屏两栏显示同一篇时两个按钮共用）：问着的时候又要问（文件夹又变了），等这一次答了再问一次，
 * 免得那一次读的是变之前的。答案没变时不换（JSON 比一下，最多 50 行），按钮和列表不重画
 */
const asking = new Map<string, Promise<void>>();
const queued = new Map<string, BacklinksOf>();
function ask(of: BacklinksOf): Promise<void> {
  const key = keyOf(of);
  const going = asking.get(key);
  if (going) {
    queued.set(key, of);
    return going;
  }
  const request = backlinks(of.folder, 'rel' in of ? { rel: of.rel } : { slug: of.slug })
    .then(answer => ({ count: Math.max(0, Number(answer.count) || 0), items: Array.isArray(answer.items) ? answer.items : [], more: answer.more, pending: Boolean(answer.pending), partial: Boolean(answer.partial), reading: Boolean(answer.reading) }), () => null)
    .then(known => { answers.set(all => (same(all[key], known) ? all : { ...all, [key]: known })); })
    .finally(() => {
      asking.delete(key);
      const next = queued.get(key);
      if (next) {
        queued.delete(key);
        void ask(next);
      }
    });
  asking.set(key, request);
  return request;
}
const same = (was: BacklinksAnswer | null | undefined, now: BacklinksAnswer | null) => was !== undefined && JSON.stringify(was) === JSON.stringify(now);

/** 还在建索引时每隔多久再问（毫秒）、最多问几次 */
const PENDING_EVERY = 2000;
const PENDING_MOST = 30;
/** 文件夹有变化以后等多久再问（去抖，毫秒） */
const CHANGED_WAIT = 1000;
/** 窗口拿回焦点时，离上次问不到这么久就不再问（毫秒） */
const FOCUS_QUIET = 1000;

/** 没列出的篇数：答的 more 是数就用它，是 true（或没给）就按 count 减去列出的 */
const unlisted = (known: BacklinksAnswer) => (typeof known.more === 'number' ? Math.max(0, known.more) : Math.max(0, known.count - known.items.length));

/** 来源那一行灰字写的位置：本文件夹的写它所在的文件夹（根上的写这一栏的名字），别的文件夹的写成「文件夹名 / 路径」 */
function placeOf(item: Backlink, here: string, ws: WorkspaceState) {
  const dir = item.dir ?? (item.path?.includes('/') ? item.path.slice(0, item.path.lastIndexOf('/')) : '');
  const column = ws.meta.groups.find(group => group.folder === item.folder);
  const folderName = column?.title || ws.folders[item.folder]?.name || '';
  if (item.folder === here) return dir || folderName;
  return dir ? (folderName ? `${folderName} / ${dir}` : dir) : folderName;
}

/** 来源在侧栏、标签里的名字：Gallery 文档不带 .html，别的带扩展名 */
function nameOf(item: Backlink) {
  const name = item.name || (item.path ? item.path.slice(item.path.lastIndexOf('/') + 1) : item.slug);
  return item.format === 'gallery-html' ? splitName(name)[0] || name : name;
}
/** 来源的条目（~文件夹/文件 id） */
const entryOf = (item: Backlink) => (item.slug.startsWith('~') ? item.slug : `~${item.folder}/${item.slug}`);

/**
 * 打开一行：单击当前标签，Ctrl/⌘ 或中键新标签，Alt 在右侧。来源在侧栏还没读到的那一层时，工作台还不认得它的条目（openReport 不开）：
 * 先照地址栏的做法按 id 问它一次（folderDoc），问不到就用回答里的名字、路径和格式，和搜索结果一样放进 reports（learnFolderDocs）；认得的不动
 */
async function openSource(item: Backlink, how: OpenHow) {
  const entry = entryOf(item);
  const fileId = fileOfEntry(entry);
  if (fileId && !workspaceStore.get().reports[entry]) {
    const dir = item.dir ?? '';
    const known = await folderDoc(item.folder, fileId).catch(() => null);
    learnFolderDocs(item.folder, null, [known ?? { id: fileId, name: item.name, path: item.path ?? (dir ? `${dir}/${item.name}` : item.name), format: item.format ?? '' }]);
  }
  await openReport(entry, { intent: how.middle ? 'new' : clickIntent(how) });
}

function BacklinkList({ answerKey, here, onDone }: { answerKey: string; here: string; onDone: () => void }) {
  const known = useStore(answers, all => all[answerKey] ?? null);
  const ws = useStore(workspaceStore);
  const entries = useMemo<MenuEntry[]>(() => {
    if (!known || known.count === 0 || known.items.length === 0) return [{ kind: 'empty', label: t('没有文档引用这篇') }];
    const items = [...known.items].sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
    const rows: MenuEntry[] = items.map(item => {
      const name = nameOf(item);
      const where = item.path ?? (item.dir ? `${item.dir}/${item.name}` : item.name);
      return {
        key: `${item.folder}/${item.slug}`,
        icon: <FileIcon fallback={iconOfFile(item.name || name, item.format)} file={{ name: item.name || name, parent: parentName(where) }} />,
        label: name,
        detail: placeOf(item, here, ws),
        onOpen: how => void openSource(item, how),
      };
    });
    const rest = unlisted(known);
    // 没看全（docs/folders.md「Not whole, said」）：文件夹还在读，或者有的文件没读到
    const unread = notWholeSaid({ partial: known.partial, reading: known.reading || known.pending });
    return [...rows, ...(rest > 0 ? [{ kind: 'empty', label: t('还有 {0} 篇', rest) } as const] : []), ...(unread ? [{ kind: 'empty', label: unread } as const] : [])];
  }, [known, here, ws.meta.groups, ws.folders]);
  const listed = entries.filter(entry => entry.kind === undefined || entry.kind === 'item').length;
  return <MenuList entries={entries} onDone={onDone} scrolled={listed} />;
}

export function BacklinksButton({ of }: { of: BacklinksOf }) {
  const key = keyOf(of);
  const pane = useBarPaneId();
  const owner = `backlinks:${pane ?? 'focus'}`;
  const open = usePopoverOwner(owner);
  const known = useStore(answers, all => all[key]);
  const button = useRef<HTMLButtonElement>(null);
  // 这一篇开始画时手上有没有记着的：没有的，答案到了淡入；有的照记着的画，不淡入（不闪）
  const start = useRef<{ key: string; had: boolean } | null>(null);
  if (start.current?.key !== key) start.current = { key, had: Boolean(answers.get()[key]?.count) };
  const lastAsked = useRef(0);

  // 换到这一篇：马上问；这个文件夹有变化：去抖 1 秒再问；窗口拿回焦点：再问
  useEffect(() => {
    let live = true;
    let timer = 0;
    const now = () => { if (!live) return; lastAsked.current = Date.now(); void ask(of); };
    now();
    const unheard = onFolderChange(message => {
      if (readFolderChange(message).id !== of.folder) return;
      clearTimeout(timer);
      timer = window.setTimeout(now, CHANGED_WAIT);
    });
    const focused = () => { if (Date.now() - lastAsked.current > FOCUS_QUIET) now(); };
    window.addEventListener('focus', focused);
    return () => { live = false; clearTimeout(timer); unheard(); window.removeEventListener('focus', focused); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // 索引还在建：每 2 秒再问，最多 30 次（换了一篇重新数）。答回来还是 pending 时自己接着排（答案没变时 store 不换，不能靠重画来排）
  const polls = useRef({ key, count: 0 });
  if (polls.current.key !== key) polls.current = { key, count: 0 };
  const pending = Boolean(known?.pending);
  useEffect(() => {
    if (!pending) return;
    let live = true;
    let timer = 0;
    const again = () => {
      if (!live || polls.current.count >= PENDING_MOST) return;
      timer = window.setTimeout(() => {
        polls.current.count += 1;
        lastAsked.current = Date.now();
        void ask(of).then(() => { if (answers.get()[key]?.pending) again(); });
      }, PENDING_EVERY);
    };
    again();
    return () => { live = false; clearTimeout(timer); };
  }, [pending, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = known?.count ?? 0;
  // 列表开着时个数没了（别的程序删了引用）：按钮留着托住列表，关上再收
  const shownCount = useRef(0);
  if (count > 0) shownCount.current = count;
  else if (!open) shownCount.current = 0;
  if (shownCount.current === 0) return null;
  const said = t('{0} 个引用', count || shownCount.current);
  const toggle = () => togglePopover({
    anchor: button.current!, ownerKey: owner, menu: true, placement: 'bottom-end', className: 'controlled bl-list',
    content: close => <BacklinkList answerKey={key} here={of.folder} onDone={close} />,
  });
  return (
    <button
      ref={button}
      className={cls('icon-btn', 'bl-btn', open && 'bl-open', !start.current.had && 'bl-fresh')}
      aria-label={said}
      aria-haspopup="menu"
      aria-expanded={open}
      data-tip={open ? undefined : t('引用了这篇的文档')}
      data-count={count || shownCount.current}
      onClick={toggle}
      onKeyDown={e => {
        if (e.key === 'ArrowDown' && !open) { e.preventDefault(); toggle(); }
      }}
    >
      <Icon name="link" />
      <span className="bl-words">{said}</span>
      <span className="bl-number" aria-hidden="true">{count || shownCount.current}</span>
    </button>
  );
}

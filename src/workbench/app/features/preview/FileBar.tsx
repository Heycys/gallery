import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import type { MenuEntry } from '../../components/Menu';
import { openMenu, usePopoverOwner } from '../../components/Popover';
import { createStore, useStore } from '../../lib/store';
import { cls } from '../../lib/util';
import { revealFolderDoc } from '../../state/folders';
import { fileParts } from '../../state/navigation';
import { splitStore, type PaneId } from '../../state/split';
import type * as api from '../../workspace/api';
import { workspaceStore, type WorkspaceState } from '../../workspace/store';
import { sizeSaid } from '../../../../shared/media.mjs';
import { isPreviewGrantId } from '../../../../shared/project-id.mjs';
import { language, t } from '../../../../shared/i18n/index.mjs';
import { splitName } from '../sidebar/SidebarFolder';
import { TabBar } from '../topbar/TabBar';
import { moreEntries, pathEntries } from '../topbar/pathEntries';
import { importAsDocument, openWithSystem } from './actions';
import { previewOfName } from './kinds';
import { BacklinksButton } from '../backlinks/BacklinksButton';
import { clock } from './MediaView';

/**
 * 文件视图的顶栏（用户 2026-12-16：“不管单标签还是多标签都统一成「一行顶栏」，不要在下面再搞一个顶栏”；docs/workbench.md「File views」的 The top bar）。
 * 图片、PDF、音视频和「全部文件」的信息页（FileInfo.tsx）都是这一条，和 Markdown、CSV 的顶栏一个样子：
 * - 左边：单标签时是面包屑「所在文件夹 / 文件名」（照 CSV 的：文件夹那一级点了在侧栏里显示，文件名点了把焦点给视图，键位马上能用）；单独查看的一个文件只有文件名；
 *   开着两个以上标签时是标签条（TabBar.tsx）。分屏时每栏一条顶栏（用户 2026-12-18 第 88 条，features/topbar/barPane.ts）：这一条是它那一栏的（pane），
 *   那一栏自己有两个以上标签时才是标签条，只有一个时就是面包屑。
 * - 右边：这一栏的视图的工具（视图用 createPortal 放进这里的 .file-view-tools：FileView.tsx 交给它自己那一栏的顶栏，分屏时两栏的工具各在各的顶栏上），最后是「···」。
 *   窄的时候工具按顶栏的宽收（顶栏是容器 file-bar：image-view.css、pdf.css）；标签条放不下时图片的工具也照这个次序先收（useSqueeze：
 *   用户 2026-12-17 照推荐定的“桌面版标签放不下时，图片的工具先收起背景和 − ＋”，网页版的标签条一样；− ＋ 中间的比例跟着一起收，不单独留一个），
 *   收到最后仍放不下的，标签条横着滚。PDF 的工具不参与（它们只按顶栏的宽收）。
 * - 「···」（fileMenuEntries）：和文档的「更多」一样分组：用默认程序打开（像文档的「在外部编辑器中打开」）/ 复制路径、复制相对路径、在文件夹中显示 /
 *   导入为文档（PDF，像文档的「转换为」）/ 底部是元信息（照 CSV、JSONL、Excel 的「更多」底部：格式、尺寸、页数、时长、大小，下一行修改时间；FileFoot）。
 * 文件视图把它那一栏显示的文件、facts、视图说的（页数、时长、视频的尺寸）记在 fileBarStore（一栏一份），顶栏照它那一栏的读
 */

/** 视图说给顶栏的：PDF 的页数，音视频的时长，视频的尺寸（图片的尺寸在 facts 里，服务器从文件头读的） */
export interface ViewerFacts { pages?: number; duration?: number; width?: number; height?: number }

/** 一栏的文件视图记下的：它显示的文件（slug）、facts（没读到是 null）、是不是已不在原处、视图说的 */
export interface FileHeadState { slug: string; facts: api.EntryFacts | null; gone: boolean; told: ViewerFacts }

interface FileBarState {
  /** 每一栏的文件视图（没有文件视图的栏没有） */
  heads: Partial<Record<PaneId, FileHeadState>>;
  /** 每一栏的顶栏右边放工具的地方（那一栏的顶栏显示的不是文件时没有） */
  slots: Partial<Record<PaneId, HTMLElement>>;
}

export const fileBarStore = createStore<FileBarState>({ heads: {}, slots: {} });

/** 一栏的顶栏的工具槽挂上、拿掉（每栏一个稳定的回调 ref，免得每次画都先拿掉再挂上；拿掉时还是这个元素才拿掉：新的先挂上） */
const slotRef = (pane: PaneId) => (node: HTMLElement | null) => fileBarStore.set(state => {
  const was = state.slots[pane];
  if (node ? was === node : !was) return state;
  return { ...state, slots: { ...state.slots, [pane]: node ?? undefined } };
});
const SLOT_REFS: Record<PaneId, (node: HTMLElement | null) => void> = { a: slotRef('a'), b: slotRef('b') };

/** 一栏的文件视图记下它的样子（FileView.tsx） */
export function noteFileHead(pane: PaneId, head: FileHeadState) {
  fileBarStore.set(state => {
    const was = state.heads[pane];
    if (was && was.slug === head.slug && was.facts === head.facts && was.gone === head.gone && sameTold(was.told, head.told)) return state;
    return { ...state, heads: { ...state.heads, [pane]: head } };
  });
}
/** 那一栏的文件视图卸下了（还是这个文件时才拿掉：换文件时新的先记下） */
export function dropFileHead(pane: PaneId, slug: string) {
  fileBarStore.set(state => (state.heads[pane]?.slug === slug ? { ...state, heads: { ...state.heads, [pane]: undefined } } : state));
}
const sameTold = (a: ViewerFacts, b: ViewerFacts) => a.pages === b.pages && a.duration === b.duration && a.width === b.width && a.height === b.height;

/** 那一栏（不给是焦点栏）的文件视图记下的（是这个文件的时候） */
function usePaneHead(slug: string, pane?: PaneId) {
  const focus = useStore(splitStore, state => state.focus);
  const at = pane ?? focus;
  return useStore(fileBarStore, state => {
    const head = state.heads[at];
    return head && head.slug === slug ? head : null;
  });
}
const headOf = (slug: string, pane?: PaneId) => {
  const head = fileBarStore.get().heads[pane ?? splitStore.get().focus];
  return head && head.slug === slug ? head : null;
};

/** 面包屑的上一级：文件所在文件夹的名字，在根目录就是这一栏的名字（照 CSV 的，DataBar.tsx dataFolderOf）；单独查看的一个文件没有 */
function folderOf(id: string, rel: string, ws: WorkspaceState): { name: string; dir: string } | null {
  if (isPreviewGrantId(id) || !ws.folders[id]) return null;
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  if (dir) return { name: dir.slice(dir.lastIndexOf('/') + 1), dir };
  const column = ws.meta.groups.find(group => group.folder === id);
  return { name: column?.title || ws.folders[id]?.name || '', dir: '' };
}

/**
 * 元信息的几行：「PNG · 960 × 600 · 552 KB」「PDF · 3 页 · 1.20 MB」「MP4 · 1920 × 1080 · 0:03 · 47.9 KB」，下一行修改时间；不是文件（链接、文件夹）时没有。
 * 大小的写法和别的「···」底部、信息页一样（KB、MB：shared/media.mjs sizeSaid；2026-12-17 视觉检查：原来这里是 KiB，同一个菜单里 CSV、Markdown 写 KB）
 */
export function factLines(name: string, head: FileHeadState | null): string[] {
  const facts = head?.facts;
  if (!facts || facts.kind !== 'file') return [];
  const preview = facts.preview;
  const format = (preview?.format ?? splitName(name)[1].slice(1)).toUpperCase();
  const width = preview?.width ?? head.told.width;
  const height = preview?.height ?? head.told.height;
  const first = [
    format,
    width && height ? `${width} × ${height}` : '',
    head.told.pages ? t('{0} 页', head.told.pages) : '',
    head.told.duration !== undefined ? clock(head.told.duration) : '',
    sizeSaid(facts.size),
  ].filter(Boolean).join(' · ');
  return [first, t('修改于 {0}', new Date(facts.mtime).toLocaleString(language === 'en' ? 'en' : 'zh-CN'))];
}

/** 「···」底部的元信息（跟着那一栏的文件视图变：菜单开着时视图读出了页数、时长，这里跟上；样子和 CSV、JSONL 的统计一样：topbar.css .tb-data-facts） */
function FileFoot({ slug, name, pane }: { slug: string; name: string; pane?: PaneId }) {
  const lines = factLines(name, usePaneHead(slug, pane));
  if (!lines.length) return null;
  return <div className="tb-data-facts file-bar-facts">{lines.map((line, at) => <div key={at}>{line}</div>)}</div>;
}

/**
 * 文件的「···」：复制路径（单独查看的文件不能换成相对路径）/ 在文件夹中显示（不在原处时没有）、用默认程序打开（预览类、在原处时）/
 * 导入为文档（PDF）/ 底部的元信息。顶栏的「···」和全屏时视图自己那一行的「···」是这一份。pane：哪一栏的（元信息照它的视图），不给是焦点栏
 */
export function fileMenuEntries(slug: string, pane?: PaneId): MenuEntry[] {
  const { id, rel } = fileParts(slug);
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const head = headOf(slug, pane);
  const facts = head?.facts ?? null;
  const gone = Boolean(head?.gone);
  const row = previewOfName(name);
  const own = Boolean(row) && !gone && (!facts || (facts.kind === 'file' && Boolean(facts.preview)));
  const grant = isPreviewGrantId(id);
  const paths = pathEntries(id, rel, { grant, gone });
  // PDF：另建一篇 Gallery 文档（放在它旁边；单独查看的放进「我的文档」），原件不动
  const importing: MenuEntry[] = own && row?.id === 'pdf' && facts?.preview
    ? [{ icon: 'importIn', label: t('导入为文档'), tip: t('照它的文字另建一篇 Gallery 文档，原来的 PDF 不动'), onSelect: () => void importAsDocument(id, rel, name, facts.preview!.stamp) }] : [];
  return moreEntries(paths, {
    open: own ? [{ icon: 'external', label: t('用默认程序打开'), tip: t('用系统给这种文件设的程序打开'), onSelect: () => void openWithSystem(id, rel) }] : [],
    transfer: importing,
    facts: factLines(name, head).length ? [{ kind: 'foot', content: <FileFoot slug={slug} name={name} pane={pane} /> }] : [],
  });
}

/**
 * 图片、PDF 把工具放在各自的槽里。窄栏时只列 CSS 实际收起来的按钮，沿用按钮自己的动作、提示和禁用状态。
 * 在打开菜单时读一遍，不需要为每个工具再监听宽度。
 */
function foldedFileTools(header: HTMLElement | null): MenuEntry[] {
  if (!header?.classList.contains('tb-split')) return [];
  const hidden = [...header.querySelectorAll<HTMLButtonElement>('.tb-file-tools button[data-file-fold]')]
    .filter(button => !button.getClientRects().length);
  return hidden.map(button => ({
    icon: button.dataset.fileFold || undefined,
    label: button.getAttribute('aria-label')!,
    disabled: button.disabled,
    check: button.getAttribute('aria-pressed') === 'true',
    tip: button.disabled ? button.dataset.tip : undefined,
    onSelect: () => { if (button.isConnected) button.click(); },
  }));
}

/** 把焦点给那一栏（不给是焦点栏）的视图（点面包屑里的文件名、点选中的标签）：看图的区域、PDF 的框、播放器，键位马上能用 */
function focusView(at?: PaneId) {
  const pane = document.querySelector(`.report-pane[data-pane="${at ?? splitStore.get().focus}"]`) ?? document;
  pane.querySelector<HTMLElement>('.file-view .image-view, .file-view iframe, .file-view video, .file-view audio')?.focus({ preventScroll: true });
}

/** 标签条放不下时图片的工具收到第几级（image-view.css [data-squeeze]）：1 收起背景和 − ＋（连中间的比例），2 再收起翻图的计数，3 再收起 ‹ ›；和窄窗口时按顶栏的宽收的次序一样 */
const SQUEEZE_MOST = 3;

/**
 * 标签条放不下时（标签加起来比它宽：TabBar.tsx 的 .over 量的那一条）先收工具，再让标签条横着滚：每次从不收量起，一级一级往上收到放得下为止
 * （都收了仍放不下就停在最后一级），所以地方够了（窗口宽了、侧栏收起、关了标签）就一级级回来，不会来回跳。顶栏的宽变了、标签和名字变了、
 * 工具换了（焦点栏换了文件）都重量；不是标签条（单标签的面包屑）时不收
 */
function useSqueeze(tabbed: boolean) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = bar.current;
    if (!header) return;
    const set = (level: number) => {
      const said = level ? String(level) : null;
      if (header.getAttribute('data-squeeze') !== said) {
        if (said) header.setAttribute('data-squeeze', said);
        else header.removeAttribute('data-squeeze');
      }
    };
    if (!tabbed) {
      set(0);
      return;
    }
    const fit = () => {
      const strip = header.querySelector<HTMLElement>('.tb-left .doc-tabs');
      let level = 0;
      for (; strip && level < SQUEEZE_MOST; level++) {
        set(level);
        if (strip.scrollWidth <= strip.clientWidth + 1) break;
      }
      set(strip ? level : 0);
    };
    fit();
    const sized = new ResizeObserver(fit);
    sized.observe(header);
    const changed = new MutationObserver(fit);
    // 右边整块（工具槽，加上晚到的「N 个引用」）：它变宽了标签条就窄了
    for (const part of header.querySelectorAll('.tb-left, .tb-right')) changed.observe(part, { childList: true, subtree: true, characterData: true });
    return () => {
      sized.disconnect();
      changed.disconnect();
      set(0);
    };
  }, [tabbed]);
  return bar;
}

/**
 * 文件视图（和信息页）的顶栏：left 是侧栏收起时的展开按钮那几个（Topbar.tsx leftControls），tabbed：换成标签条；
 * sideBySide：两栏并排时按各自宽度收起工具，只有显示标签条的一栏常显底部分隔线（topbar.css）。
 * pane：这一条是哪一栏的（每栏一条顶栏，第 88 条；工具槽、元信息、标签条都是那一栏的），place：它在哪一头（Topbar.tsx 的 tb-start、tb-end）
 */
export function FileTopbar({ slug, left, tabbed, sideBySide = false, pane, place }: { slug: string; left: ReactNode; tabbed: boolean; sideBySide?: boolean; pane?: PaneId; place?: string }) {
  const ws = useStore(workspaceStore);
  const focus = useStore(splitStore, state => state.focus);
  const at = pane ?? focus;
  const moreKey = pane ? `topbar-more:${pane}` : 'topbar-more';
  const moreOpen = usePopoverOwner(moreKey);
  const { id, rel } = fileParts(slug);
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  const folder = folderOf(id, rel, ws);
  const bar = useSqueeze(tabbed);
  return (
    <header ref={bar} className={cls('topbar', 'tb-file', place, tabbed && 'tb-tabbed', sideBySide && 'tb-split')}>
      <div className="tb-left">
        {left}
        {tabbed ? <TabBar pane={pane} onCurrent={() => focusView(at)} /> : (
          <div className="crumbs">
            {folder && (
              <span className="crumb-wrap">
                <button className="crumb" data-folder-crumb="" data-tip={t('在侧栏里显示')} onClick={() => revealFolderDoc(id, folder.dir)}>
                  <span className="t" data-tip-cut="">{folder.name}</span>
                </button>
              </span>
            )}
            <span className="crumb-wrap">
              {folder && <span className="crumb-sep">/</span>}
              <button className="crumb" data-current="" onClick={() => focusView(at)}>
                <span className="t" data-tip-cut="">{name}</span>
              </button>
            </span>
          </div>
        )}
      </div>
      <div className="tb-right">
        <span className="file-view-tools tb-file-tools" ref={SLOT_REFS[at]} />
        {/* 「N 个引用」（0.5.2 双链，features/backlinks/）：添加的文件夹里的文件，按路径问（图片、PDF 没有记录）；单独查看的文件、单独打开的文件没有 */}
        {folder && !ws.folders[id]?.loose && <BacklinksButton of={{ folder: id, rel }} />}
        <button
          className={cls('icon-btn', moreOpen && 'menu-open')}
          data-tip={t('更多操作')}
          aria-label={t('操作')}
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={event => {
            const tools = foldedFileTools(bar.current);
            const entries = fileMenuEntries(slug, at);
            openMenu(event.currentTarget, tools.length ? [...tools, { kind: 'sep' }, ...entries] : entries, { placement: 'bottom-end', ownerKey: moreKey });
          }}
        >
          <Icon name="moreLg" />
        </button>
      </div>
    </header>
  );
}
